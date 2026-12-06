/**
 * Round 84 — the working copy of a site hosted elsewhere (see working-copy.ts for the idea and the rules).
 *
 * Two long jobs, both run in the background with a note the page shows as they go:
 *   makeCopy  — download the whole old site (kept as a snapshot outside any web folder), put it on a temporary
 *               address here with the new design on top, and list it in the customer's sites.
 *   goLive    — upload the snapshot into a dated backup folder on the customer's server (first time only), then
 *               upload every file of the working copy that differs from what is on their server.
 * putBack uploads the snapshot over the site again. Nothing on the customer's server is ever deleted.
 */
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { assertSiteOwner, createSite, getSite, listSites, portalSql, saveVersion, writeAudit } from "./db.server.ts";
import { fileSha256 } from "./crypto.ts";
import { isForbiddenPath, type RemoteFs } from "./sftp.ts";
import type { PortalFile } from "./types.ts";
import {
  backupFolderName, designFits, COPY_MAX_BYTES, COPY_MAX_FILES, COPY_MAX_ONE_FILE, EDIT_MAX_BYTES, EDIT_MAX_FILES, EDIT_MAX_ONE_FILE, isEditablePath, keptPages, needsItsServer,
  skipRemote, toUpload, workingLabel, type CopyStatus,
} from "./working-copy.ts";

export type CopyRecord = {
  id: string;
  customer_id: string;
  target_site_id: string;
  working_site_id: string;
  look_id: string;
  status: CopyStatus;
  note: string;
  kept: string[];
  files: number;
  bytes: number;
  backup_folder: string;
  snapshot_dir: string;
  target_domain: string;
  working_domain: string;
  updated_at: string;
};

let ready = false;
async function table() {
  const sql = await portalSql();
  if (!ready) {
    await sql.query(`create table if not exists portal_copies (
      id text primary key,
      customer_id text not null,
      target_site_id text not null,
      working_site_id text not null default '',
      look_id text not null default '',
      status text not null,
      note text not null default '',
      kept text not null default '[]',
      files integer not null default 0,
      bytes bigint not null default 0,
      backup_folder text not null default '',
      snapshot_dir text not null default '',
      target_domain text not null default '',
      working_domain text not null default '',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`);
    ready = true;
  }
  return sql;
}
/** Tests start from an empty store each time. */
export function forgetCopiesTable(): void {
  ready = false;
}

function row(r: Record<string, unknown>): CopyRecord {
  let kept: string[] = [];
  try {
    kept = (JSON.parse(String(r.kept || "[]")) as unknown[]).map(String);
  } catch {
    kept = [];
  }
  return {
    id: String(r.id), customer_id: String(r.customer_id), target_site_id: String(r.target_site_id), working_site_id: String(r.working_site_id ?? ""), look_id: String(r.look_id ?? ""),
    status: r.status as CopyStatus, note: String(r.note ?? ""), kept, files: Number(r.files ?? 0), bytes: Number(r.bytes ?? 0), backup_folder: String(r.backup_folder ?? ""),
    snapshot_dir: String(r.snapshot_dir ?? ""), target_domain: String(r.target_domain ?? ""), working_domain: String(r.working_domain ?? ""),
    updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at ?? ""),
  };
}

async function patch(id: string, set: Partial<Omit<CopyRecord, "id" | "customer_id" | "kept">> & { kept?: string[] }): Promise<void> {
  const sql = await table();
  const keys = Object.keys(set) as (keyof typeof set)[];
  if (!keys.length) return;
  const values = keys.map((k) => (k === "kept" ? JSON.stringify(set.kept ?? []) : (set[k] as unknown)));
  await sql.query(`update portal_copies set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [id, ...values]);
}

/** The copy a site belongs to, whether it is the outside site or the working copy of one. Newest first. */
export async function copyForSite(siteId: string, customerId: string): Promise<CopyRecord | undefined> {
  const sql = await table();
  const rows = await sql.query(`select * from portal_copies where customer_id = $1 and (target_site_id = $2 or working_site_id = $2) order by created_at desc limit 1`, [customerId, siteId]);
  return rows[0] ? row(rows[0]) : undefined;
}

/** r94: forget a working copy that never went live (its site was taken off the list). The snapshot on disk stays. */
export async function dropCopy(id: string): Promise<void> {
  const sql = await table();
  await sql.query(`delete from portal_copies where id = $1 and status in ('ready', 'failed')`, [id]);
}

/** Every working copy on an account: working site id → the address it is a copy of. For the list of sites. */
export async function copiesOf(customerId: string): Promise<Record<string, string>> {
  const sql = await table();
  const rows = await sql.query(`select working_site_id, target_domain from portal_copies where customer_id = $1 and working_site_id <> ''`, [customerId]);
  return Object.fromEntries(rows.map((r) => [String(r.working_site_id), String(r.target_domain)]));
}

/** Where snapshots are kept: beside the hosted sites' folder, never inside one, so no web address reaches them. */
async function snapshotBase(): Promise<string> {
  const { hostedDir } = await import("@/lib/hosting/hosted.server");
  return join(dirname(resolve(hostedDir())), "site-backups");
}

async function walkDisk(root: string, rel = "", out: string[] = []): Promise<string[]> {
  for (const e of await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith(".")) continue;
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walkDisk(root, path, out);
    else if (e.isFile()) out.push(path);
  }
  return out;
}

const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");

export type CopyDeps = { /** r92: move one old page into the new design (tests give a stand-in). */ restyle?: (old: { path: string; html: string }, model: { path: string; html: string }) => Promise<string | undefined>; openRemote?: (site: NonNullable<Awaited<ReturnType<typeof getSite>>>) => Promise<{ fs: RemoteFs; root: string; opened: boolean } | { error: string }>; lookFiles?: (lookId: string) => Promise<PortalFile[] | undefined>; now?: () => Date };

async function remoteFor(site: NonNullable<Awaited<ReturnType<typeof getSite>>>, deps: CopyDeps) {
  if (deps.openRemote) return deps.openRemote(site);
  return (await import("./publish.server.ts")).openTarget(site);
}

async function lookFilesOf(lookId: string, deps: CopyDeps): Promise<PortalFile[] | undefined> {
  if (deps.lookFiles) return deps.lookFiles(lookId);
  const { readSite, readImage } = await import("@/lib/pages.server");
  const site = await readSite(lookId);
  if (!site) return undefined;
  const { exportStaticSite } = await import("./export.ts");
  const { safeFilePath } = await import("@/lib/hosting/hosted");
  return (await exportStaticSite(site, (name) => readImage(lookId, name))).filter((f) => safeFilePath(f.path));
}

/**
 * Start a working copy of `targetSiteId` (a connected site hosted elsewhere) with the design `lookId`, which must
 * be one of this account's own built sites. Answers at once; `run` is the job (the caller does not wait for it).
 */
export async function startCopy(input: { customerId: string; targetSiteId: string; lookId: string; owner?: string; /** r92: the login whose gas pays for moving the other pages into the new design. */ accountId?: string }, deps: CopyDeps = {}): Promise<{ ok: true; copy: CopyRecord; run: Promise<void> } | { ok: false; error: string }> {
  const { OWN_HOST } = await import("@/lib/hosting/hosted");
  const target = await assertSiteOwner(input.targetSiteId, input.customerId);
  if (!target || target.customer_id !== input.customerId) return { ok: false, error: "That site is not on this account." };
  if (!target.host || target.host === OWN_HOST) return { ok: false, error: "A working copy is for a site hosted somewhere else. Connect the site first." };
  if (!/^[a-f0-9]{16}$/.test(input.lookId) || !(await listSites(input.customerId)).some((s) => s.made_site_id === input.lookId)) return { ok: false, error: "Pick one of the designs on your account." };
  // r88: and only a design the builder made from this same site.
  if (!deps.lookFiles) {
    const made = await (await import("@/lib/pages.server")).readSite(input.lookId).catch(() => undefined);
    if (!made || !designFits(made, target.live_domain)) return { ok: false, error: `That design was not made from ${target.live_domain}. Build designs for ${target.live_domain} first.` };
  }
  const before = await copyForSite(target.id, input.customerId);
  if (before && before.status !== "failed") return { ok: false, error: before.status === "copying" ? "A working copy of this site is being made right now." : "This site already has a working copy. Open it from Your sites." };
  const sql = await table();
  const id = newId();
  await sql.query(`insert into portal_copies (id, customer_id, target_site_id, look_id, status, note, target_domain) values ($1,$2,$3,$4,'copying','Starting',$5)`, [id, input.customerId, target.id, input.lookId, target.live_domain]);
  const copy = (await copyForSite(target.id, input.customerId))!;
  const run = makeCopy(copy, input.owner || "house", deps, input.accountId || "").catch(async (error) => {
    console.error(`[copy] ${target.live_domain}: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
    await patch(id, { status: "failed", note: "Something went wrong on our side while copying. Your live site was not touched. Please try again." }).catch(() => undefined);
  });
  return { ok: true, copy, run };
}

async function makeCopy(copy: CopyRecord, owner: string, deps: CopyDeps, payer = ""): Promise<void> {
  const fail = (note: string) => patch(copy.id, { status: "failed", note });
  const target = await getSite(copy.target_site_id);
  if (!target) return fail("That site is no longer on this account.");
  const domain = target.live_domain;
  const hosting = await import("@/lib/hosting/hosted.server");
  const base = hosting.baseDomain();
  if (!base) return fail("Working copies are not switched on for this install yet.");

  // 1. The whole old site, into a snapshot folder no web address reaches.
  await patch(copy.id, { note: `Connecting to ${domain}` });
  const remote = await remoteFor(target, deps);
  if ("error" in remote) return fail(`${remote.error} Your live site was not touched.`);
  const stamp = backupFolderName((deps.now ?? (() => new Date()))());
  const snapshot = join(await snapshotBase(), domain, stamp.replace(/^_backup-/, ""));
  const oldPaths: string[] = [];
  let bytes = 0;
  let skippedBig = 0;
  let over = "";
  try {
    const top = await remote.fs.list(remote.root).catch(() => []);
    const made = needsItsServer(top.map((e) => e.name));
    if (made) return fail(`${domain} is made by ${made}, so its pages are not files we can restyle. To redesign it, the site needs to move to our hosting. Your live site was not touched.`);
    const walk = async (rel: string): Promise<void> => {
      if (over) return;
      const dir = rel ? `${remote.root.replace(/\/+$/, "")}/${rel}` : remote.root;
      for (const e of await remote.fs.list(dir).catch(() => [])) {
        if (over) return;
        const isDir = e.type === "d";
        if (skipRemote(e.name, isDir)) continue;
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (path.includes("..")) continue;
        if (isDir) {
          await walk(path);
          continue;
        }
        const data = await remote.fs.get(`${remote.root.replace(/\/+$/, "")}/${path}`);
        if (!data) continue;
        if (data.length > COPY_MAX_ONE_FILE) {
          skippedBig += 1;
          continue;
        }
        if (oldPaths.length >= COPY_MAX_FILES || bytes + data.length > COPY_MAX_BYTES) {
          over = `${domain} is larger than we can copy today (more than ${COPY_MAX_FILES.toLocaleString("en-US")} files or ${Math.round(COPY_MAX_BYTES / 1_000_000)} MB).`;
          return;
        }
        const dest = join(snapshot, path);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, data);
        oldPaths.push(path);
        bytes += data.length;
        if (oldPaths.length % 20 === 0) await patch(copy.id, { note: `Copying your site: ${oldPaths.length} files so far` });
      }
    };
    await walk("");
  } finally {
    if (remote.opened) await remote.fs.end?.().catch(() => undefined);
  }
  if (over) return fail(`${over} Reply to any email from us and we will help. Your live site was not touched.`);
  if (!oldPaths.length) return fail(`No files were found on ${domain}. Check the folder in its server details (Edit FTP). Your live site was not touched.`);

  // 2. The new design.
  await patch(copy.id, { note: "Applying your new design", files: oldPaths.length, bytes, snapshot_dir: snapshot });
  const look = await lookFilesOf(copy.look_id, deps);
  if (!look?.some((f) => f.path === "index.html")) return fail("That design is not stored here any more. Build it again, then try once more. Your live site was not touched.");

  // 3. A temporary address on this server: the old site, with the new design's files on top.
  const label = workingLabel(domain);
  let host = "";
  for (let n = 1; n <= 30 && !host; n += 1) {
    const candidate = `${n === 1 ? label : `${label}-${n}`}.${base}`;
    if (label && !(await hosting.isHosted(candidate))) host = candidate;
  }
  if (!host) return fail("A temporary address could not be made for the working copy. Please tell us.");
  // (A holding page registers the address with the web server; the site's files then replace it.)
  const held = await hosting.putHolding({ domain: host, owner, host: { name: base, url: `https://${base}/` } });
  if (!held.ok) return fail(`${held.error} Your live site was not touched.`);
  const live = join(resolve(hosting.hostedDir()), host);
  await cp(snapshot, live, { recursive: true, force: true });
  for (const f of look) {
    const dest = resolve(live, f.path);
    if (dest !== live && !dest.startsWith(live + sep)) continue;
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, f.bytes);
  }

  // 4. Listed in the customer's sites, with the pages and style sheets handed to the builder.
  const { OWN_HOST } = await import("@/lib/hosting/hosted");
  const site = await createSite(copy.customer_id, { made_site_id: "", live_domain: host, host: OWN_HOST, protocol: "sftp", port: 22, username: "", web_root: "/", daily_limit: 100, monthly_limit: 1000 }, "own-hosting");
  const lookPaths = new Set(look.map((f) => f.path));
  const forBuilder: PortalFile[] = [...look];
  let editBytes = look.reduce((n, f) => n + f.bytes.length, 0);
  const { typeOf } = await import("./publish.server.ts");
  for (const path of oldPaths) {
    if (lookPaths.has(path) || !isEditablePath(path) || forBuilder.length >= EDIT_MAX_FILES) continue;
    const data = await readFile(join(snapshot, path)).catch(() => undefined);
    if (!data || data.length > EDIT_MAX_ONE_FILE || editBytes + data.length > EDIT_MAX_BYTES) continue;
    editBytes += data.length;
    forBuilder.push({ path, type: typeOf(path), bytes: data, sha256: fileSha256(data) });
  }
  // 5. r92 (Bob: "it should do all the pages they have, so much more thorough"): every old page the new design
  //    has no page for is moved into the new design, one at a time, on the login's gas. A page that cannot be
  //    moved (or once the tank is empty) stays as it was and is listed.
  let kept = keptPages(oldPaths, [...lookPaths]);
  let moved = 0;
  let ranDry = false;
  const model = look.filter((f) => /\.html?$/i.test(f.path)).sort((a, b) => Number(a.path === "index.html") - Number(b.path === "index.html"))[0];
  const restyle = deps.restyle ?? (payer && (await (await import("./claude-edit.server.ts")).builderAvailable().catch(() => false)) ? (await import("./claude-edit.server.ts")).restylePage : undefined);
  if (restyle && model && kept.length) {
    const tokens = payer ? await import("./tokens.server.ts") : undefined;
    const { canSpend } = await import("./tokens.ts");
    const { metered } = await import("@/lib/cost-meter.server");
    const todo = kept.slice(0, 40);
    for (const [i, path] of todo.entries()) {
      if (tokens && !canSpend(await tokens.balanceOf(payer))) {
        ranDry = true;
        break;
      }
      await patch(copy.id, { note: `Moving your other pages into the new design: ${i + 1} of ${todo.length}` });
      const old = await readFile(join(snapshot, path), "utf8").catch(() => "");
      if (!old || old.length > 400_000) continue;
      try {
        const { result, millis } = await metered(() => restyle({ path, html: old }, { path: model.path, html: model.bytes.toString("utf8") }));
        if (tokens && millis > 0) await tokens.chargeUse(payer, millis, `Pages moved into the new design (${domain})`, `restyle:${copy.id}`).catch(() => 0);
        if (!result) continue;
        const bytes = Buffer.from(result);
        const dest = resolve(live, path);
        if (dest !== live && !dest.startsWith(live + sep)) continue;
        await writeFile(dest, bytes);
        const next: PortalFile = { path, type: typeOf(path), bytes, sha256: fileSha256(bytes) };
        const at = forBuilder.findIndex((f) => f.path === path);
        if (at >= 0) forBuilder[at] = next;
        else forBuilder.push(next);
        kept = kept.filter((p) => p !== path);
        moved += 1;
      } catch (error) {
        console.info(`[copy] ${domain}: ${path} could not be moved into the new design: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`);
      }
    }
  }
  await saveVersion(copy.customer_id, "baseline", `Working copy of ${domain} with the new design applied.`, forBuilder, undefined, site.id);
  await patch(copy.id, {
    status: "ready", working_site_id: site.id, working_domain: host, kept: kept.slice(0, 300),
    note: `Ready. ${oldPaths.length} files were copied${skippedBig ? ` (${skippedBig} very large file${skippedBig === 1 ? " was" : "s were"} left out)` : ""}. ${moved ? `${moved} of your other pages ${moved === 1 ? "was" : "were"} moved into the new design. ` : ""}${kept.length ? `${kept.length} old page${kept.length === 1 ? " was" : "s were"} kept as ${kept.length === 1 ? "it was" : "they were"}${ranDry ? " because the tank ran dry: fill up, then ask the builder to restyle them" : ""}.` : "Every page is in the new design."}`,
  });
  await writeAudit(copy.customer_id, "customer", "copy.made", `${domain} → ${host}, ${oldPaths.length} files`, "", site.id);
  console.info(`[copy] ${domain}: working copy at ${host} (${oldPaths.length} old files, ${look.length} new, ${kept.length} old pages kept)`);
}

async function hashes(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const path of await walkDisk(root)) {
    const data = await readFile(join(root, path)).catch(() => undefined);
    if (data) out[path] = fileSha256(data);
  }
  return out;
}

async function uploadSet(fs: RemoteFs, root: string, from: string, paths: string[], prefix: string, tick: (done: number) => Promise<void>): Promise<number> {
  const base = root.replace(/\/+$/, "");
  let done = 0;
  for (const path of paths) {
    if (isForbiddenPath(path) || path.includes("..")) continue;
    const data = await readFile(join(from, path)).catch(() => undefined);
    if (!data) continue;
    const dest = `${base}/${prefix}${path}`;
    await fs.mkdir(dest.slice(0, dest.lastIndexOf("/")) || "/", true);
    await fs.put(dest, data);
    done += 1;
    if (done % 15 === 0) await tick(done);
  }
  return done;
}

const pushedFile = (copy: CopyRecord) => join(dirname(copy.snapshot_dir), `${copy.id}.on-server.json`);

async function readyFor(customerId: string, workingSiteId: string, want: CopyStatus[]): Promise<{ copy: CopyRecord; target: NonNullable<Awaited<ReturnType<typeof getSite>>>; workDir: string } | { error: string }> {
  const copy = await copyForSite(workingSiteId, customerId);
  if (!copy || copy.working_site_id !== workingSiteId) return { error: "This is not a working copy." };
  if (!want.includes(copy.status)) return { error: copy.status === "pushing" ? "It is being put live right now." : "This working copy is not ready for that yet." };
  const target = await assertSiteOwner(copy.target_site_id, customerId);
  if (!target) return { error: "The site this is a copy of is no longer on your account." };
  const hosting = await import("@/lib/hosting/hosted.server");
  return { copy, target, workDir: join(resolve(hosting.hostedDir()), copy.working_domain) };
}

/** Put the working copy live on the customer's own server. The first time, their old site is backed up there first. */
export async function startGoLive(customerId: string, workingSiteId: string, deps: CopyDeps = {}): Promise<{ ok: true; run: Promise<void> } | { ok: false; error: string }> {
  const got = await readyFor(customerId, workingSiteId, ["ready", "live"]);
  if ("error" in got) return { ok: false, error: got.error };
  const { copy, target, workDir } = got;
  const wasStatus = copy.status;
  await patch(copy.id, { status: "pushing", note: `Connecting to ${copy.target_domain}` });
  const run = (async () => {
    const remote = await remoteFor(target, deps);
    if ("error" in remote) return patch(copy.id, { status: wasStatus, note: `${remote.error} Nothing was changed on ${copy.target_domain}.` });
    try {
      let folder = copy.backup_folder;
      const oldPaths = await walkDisk(copy.snapshot_dir);
      if (!folder) {
        folder = backupFolderName((deps.now ?? (() => new Date()))());
        await patch(copy.id, { note: `Backing up your old site into the folder ${folder} on your server` });
        await uploadSet(remote.fs, remote.root, copy.snapshot_dir, oldPaths, `${folder}/`, (n) => patch(copy.id, { note: `Backing up your old site: ${n} of ${oldPaths.length} files` }));
        await patch(copy.id, { backup_folder: folder });
      }
      const current = await hashes(workDir);
      const onServer: Record<string, string> = await readFile(pushedFile(copy), "utf8").then((t) => JSON.parse(t) as Record<string, string>).catch(async () => hashes(copy.snapshot_dir));
      const list = toUpload(current, onServer);
      await patch(copy.id, { note: `Uploading ${list.length} file${list.length === 1 ? "" : "s"} to ${copy.target_domain}` });
      const sent = await uploadSet(remote.fs, remote.root, workDir, list, "", (n) => patch(copy.id, { note: `Uploading to ${copy.target_domain}: ${n} of ${list.length} files` }));
      await writeFile(pushedFile(copy), JSON.stringify({ ...onServer, ...current }));
      await patch(copy.id, { status: "live", note: `Live on ${copy.target_domain}. ${sent} file${sent === 1 ? " was" : "s were"} uploaded. Your old site is saved in the folder ${folder} on your server, and we keep a copy too.` });
      await writeAudit(customerId, "customer", "copy.live", `${copy.working_domain} → ${copy.target_domain}, ${sent} files, backup ${folder}`, "", workingSiteId);
      console.info(`[copy] ${copy.target_domain}: live from ${copy.working_domain} (${sent} files, backup ${folder})`);
    } catch (error) {
      console.error(`[copy] go live ${copy.target_domain}: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
      await patch(copy.id, { status: wasStatus, note: `The upload to ${copy.target_domain} stopped part way. Press the button again to finish it; files already sent are simply sent again.` });
    } finally {
      if (remote.opened) await remote.fs.end?.().catch(() => undefined);
    }
  })();
  return { ok: true, run };
}

/** Put the old site back: every file of the snapshot is uploaded over the site again. */
export async function startPutBack(customerId: string, workingSiteId: string, deps: CopyDeps = {}): Promise<{ ok: true; run: Promise<void> } | { ok: false; error: string }> {
  const got = await readyFor(customerId, workingSiteId, ["live"]);
  if ("error" in got) return { ok: false, error: got.error };
  const { copy, target } = got;
  await patch(copy.id, { status: "pushing", note: `Connecting to ${copy.target_domain}` });
  const run = (async () => {
    const remote = await remoteFor(target, deps);
    if ("error" in remote) return patch(copy.id, { status: "live", note: `${remote.error} Nothing was changed on ${copy.target_domain}.` });
    try {
      const oldPaths = await walkDisk(copy.snapshot_dir);
      const sent = await uploadSet(remote.fs, remote.root, copy.snapshot_dir, oldPaths, "", (n) => patch(copy.id, { note: `Putting your old site back: ${n} of ${oldPaths.length} files` }));
      const old = await hashes(copy.snapshot_dir);
      const was: Record<string, string> = await readFile(pushedFile(copy), "utf8").then((t) => JSON.parse(t) as Record<string, string>).catch(() => ({}));
      await writeFile(pushedFile(copy), JSON.stringify({ ...was, ...old }));
      const extra = Object.keys(was).filter((p) => !(p in old)).length;
      await patch(copy.id, { status: "ready", note: `Your old site is back on ${copy.target_domain} (${sent} files).${extra ? ` ${extra} file${extra === 1 ? "" : "s"} that only the new design has were left on your server; nothing on the old site links to them.` : ""} The working copy is still here.` });
      await writeAudit(customerId, "customer", "copy.putback", `${copy.target_domain}, ${sent} files`, "", workingSiteId);
    } catch (error) {
      console.error(`[copy] put back ${copy.target_domain}: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
      await patch(copy.id, { status: "live", note: `Putting the old site back stopped part way. Press the button again to finish it.` });
    } finally {
      if (remote.opened) await remote.fs.end?.().catch(() => undefined);
    }
  })();
  return { ok: true, run };
}
