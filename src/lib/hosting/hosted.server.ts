/**
 * Round 58 — the hosted-sites store and the writer (see hosted.ts for what this is).
 * Folder: HOSTED_SITES_DIR (default /srv/sites), one sub-folder per domain. The web server serves it.
 */
import { cp, lstat, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { cleanDomain, freeSubdomain, holdingPage, safeFilePath, subdomainLabel } from "./hosted.ts";

export type HostedSite = { domain: string; look_id: string; owner: string; status: "live" | "off"; files: number; note: string; created_at: string; updated_at: string };

export function hostedDir(): string {
  return (process.env.HOSTED_SITES_DIR || "/srv/sites").replace(/\/+$/, "");
}

/** The address visitors' domains must point at (shown with the DNS records). */
export function serverIp(): string {
  return (process.env.HOSTED_SERVER_IP || "").trim();
}

let ready: Promise<void> | null = null;
type SqlLike = { query: (text: string, params?: unknown[]) => Promise<unknown> };
let testSql: SqlLike | null = null;
/** Tests only: node's test runner cannot load the app's own database module, so a test hands in a database. */
export function useSqlForTests(sql: SqlLike | null): void {
  testSql = sql;
  ready = null;
}
async function table() {
  // Under node's test runner (the portal's test store) the app's own database module cannot load; use that store.
  const testStore = process.env.PORTAL_TEST_STORE === "pglite" && !process.env.DATABASE_URL && !process.env.GROK_PROJECT_ID && !process.env.VERCEL;
  const sql = (testSql ?? (testStore ? await (await import("../portal/db.server.ts")).portalSql() : await (await import("../db.ts")).getSql())) as Awaited<ReturnType<typeof import("../db.ts").getSql>>;
  ready ??= (async () => {
    await sql.query(`create table if not exists hosted_sites (
      domain text primary key,
      look_id text not null,
      owner text not null default 'house',
      status text not null default 'live',
      files integer not null default 0,
      note text not null default '',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`);
  })();
  await ready;
  return sql;
}

const row = (r: Record<string, unknown>): HostedSite => ({
  domain: String(r.domain),
  look_id: String(r.look_id),
  owner: String(r.owner ?? "house"),
  status: r.status === "off" ? "off" : "live",
  files: Number(r.files ?? 0),
  note: String(r.note ?? ""),
  created_at: new Date(String(r.created_at)).toISOString(),
  updated_at: new Date(String(r.updated_at)).toISOString(),
});

export async function listHosted(): Promise<HostedSite[]> {
  const sql = await table();
  const rows = (await sql.query("select * from hosted_sites order by updated_at desc limit 500")) as Record<string, unknown>[];
  return rows.map(row);
}

/** The web server's question before it gets a certificate for a name: is this domain live here? */
export async function isHosted(host: string): Promise<boolean> {
  const domain = cleanDomain(host);
  if (!domain) return false;
  const sql = await table();
  const rows = (await sql.query("select 1 from hosted_sites where domain = $1 and status = 'live' limit 1", [domain])) as unknown[];
  return rows.length > 0;
}

/**
 * Put a finished look live on a domain: export it as plain files and swap them into the domain's folder in one
 * move, so visitors never see a half-written site. Putting it live again replaces the files (an update).
 */
export async function putLive(input: { domain: string; lookId: string; owner?: string }): Promise<{ ok: true; site: HostedSite } | { ok: false; error: string }> {
  const domain = cleanDomain(input.domain);
  if (!domain) return { ok: false, error: "That is not a domain name. Use a name like example.com." };
  if (!/^[a-f0-9]{16}$/.test(input.lookId)) return { ok: false, error: "That look was not found." };
  const { readSite, readImage } = await import("@/lib/pages.server");
  const site = await readSite(input.lookId);
  if (!site) return { ok: false, error: "That look is not stored on this server any more. Build it again." };
  const { exportStaticSite } = await import("@/lib/portal/export");
  const files = (await exportStaticSite(site, (name) => readImage(input.lookId, name))).filter((f) => safeFilePath(f.path));
  if (!files.some((f) => f.path === "index.html")) return { ok: false, error: "That look has no finished homepage to put live." };
  const base = hostedDir();
  const next = join(base, `.next-${domain}-${Date.now()}`);
  const live = join(base, domain);
  const old = join(base, `.old-${domain}-${Date.now()}`);
  try {
    for (const file of files) {
      const target = join(next, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.bytes);
    }
    await rename(live, old).catch(() => undefined);
    await rename(next, live);
    await rm(old, { recursive: true, force: true }).catch(() => undefined);
  } catch (error) {
    await rm(next, { recursive: true, force: true }).catch(() => undefined);
    console.error(`[hosting] ${domain}: could not write the site (${error instanceof Error ? error.message.slice(0, 160) : "error"})`);
    return { ok: false, error: `The site's files could not be written on this server (${hostedDir()}). Check that the folder exists and the engine may write to it.` };
  }
  const sql = await table();
  const rows = (await sql.query(
    `insert into hosted_sites (domain, look_id, owner, status, files) values ($1, $2, $3, 'live', $4)
     on conflict (domain) do update set look_id = excluded.look_id, owner = excluded.owner, status = 'live', files = excluded.files, updated_at = now()
     returning *`,
    [domain, input.lookId, input.owner || "house", files.length],
  )) as Record<string, unknown>[];
  console.info(`[hosting] ${domain}: live from look ${input.lookId} (${files.length} files, ${files.filter((f) => f.path.endsWith(".html")).length} pages)`);
  return { ok: true, site: row(rows[0]!) };
}

/**
 * r71: hosting with no site yet. The name answers with a holding page until a look is put live on it (putLive
 * replaces the folder). Never overwrites a real site.
 */
export async function putHolding(input: { domain: string; owner?: string; host: { name: string; url: string } }): Promise<{ ok: true; site: HostedSite } | { ok: false; error: string }> {
  const domain = cleanDomain(input.domain);
  if (!domain) return { ok: false, error: "That is not a domain name." };
  const sql = await table();
  const have = (await sql.query("select look_id, status from hosted_sites where domain = $1", [domain])) as { look_id: string; status: string }[];
  if (have[0]?.look_id && have[0].status === "live") return { ok: false, error: "A site is already live on that name." };
  try {
    const live = join(hostedDir(), domain);
    await mkdir(live, { recursive: true });
    await writeFile(join(live, "index.html"), holdingPage(domain, input.host));
  } catch (error) {
    console.error(`[hosting] ${domain}: could not write the holding page (${error instanceof Error ? error.message.slice(0, 160) : "error"})`);
    return { ok: false, error: `The holding page could not be written on this server (${hostedDir()}).` };
  }
  const rows = (await sql.query(
    `insert into hosted_sites (domain, look_id, owner, status, files, note) values ($1, '', $2, 'live', 1, 'holding page')
     on conflict (domain) do update set look_id = '', owner = excluded.owner, status = 'live', files = 1, note = 'holding page', updated_at = now()
     returning *`,
    [domain, input.owner || "house"],
  )) as Record<string, unknown>[];
  console.info(`[hosting] ${domain}: live with a holding page`);
  return { ok: true, site: row(rows[0]!) };
}

/** Take a site off the air: its files are removed and the web server stops answering for the name. */
export async function takeDown(domainInput: string): Promise<boolean> {
  const domain = cleanDomain(domainInput);
  if (!domain) return false;
  const sql = await table();
  const rows = (await sql.query("update hosted_sites set status = 'off', updated_at = now() where domain = $1 returning domain", [domain])) as unknown[];
  await rm(join(hostedDir(), domain), { recursive: true, force: true }).catch(() => undefined);
  if (rows.length) console.info(`[hosting] ${domain}: taken down`);
  return rows.length > 0;
}

/**
 * r94: take a site off the air but keep its files, for a site its owner removed from their list. The folder is
 * moved beside the sites folder (no web address reaches it), so it can be put back by hand if they change their mind.
 */
export async function shelve(domainInput: string): Promise<{ ok: boolean; kept: string }> {
  const domain = cleanDomain(domainInput);
  if (!domain) return { ok: false, kept: "" };
  const sql = await table();
  await sql.query("update hosted_sites set status = 'off', updated_at = now() where domain = $1", [domain]);
  const from = join(hostedDir(), domain);
  const { dirname, resolve } = await import("node:path");
  const { mkdir, rename, stat } = await import("node:fs/promises");
  if (!(await stat(from).catch(() => undefined))) return { ok: true, kept: "" };
  const base = join(dirname(resolve(hostedDir())), "site-backups", "_removed");
  await mkdir(base, { recursive: true });
  const kept = join(base, `${domain}-${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 12)}`);
  await rename(from, kept);
  console.info(`[hosting] ${domain}: off the air, files kept`);
  return { ok: true, kept };
}

/** The install's own domain that customers' free addresses hang off (HOSTED_BASE_DOMAIN, e.g. "bob.me"). Empty = off. */
export function baseDomain(): string {
  return cleanDomain(process.env.HOSTED_BASE_DOMAIN || "");
}

/**
 * r60: a chosen look goes live at once on a free address under the install's domain ("cafe501.bob.me"), so the
 * customer's email carries a real site, not a preview. The same look keeps its address when chosen again; another
 * site with the same name gets "-2". Returns undefined when this is switched off or cannot be done (the caller
 * then links the preview as before).
 */
export async function hostChosenLook(lookId: string, name: string, owner = "house"): Promise<{ domain: string; url: string } | undefined> {
  const base = baseDomain();
  if (!base || !/^[a-f0-9]{16}$/.test(lookId)) return undefined;
  try {
    const sql = await table();
    const mine = (await sql.query("select domain from hosted_sites where look_id = $1 and status = 'live' and domain like $2 order by created_at limit 1", [lookId, `%.${base}`])) as { domain: string }[];
    let domain = mine[0]?.domain ?? "";
    if (!domain) {
      const label = subdomainLabel(name) || `site-${lookId.slice(0, 8)}`;
      const used = new Set(((await sql.query("select domain from hosted_sites where domain like $1", [`${label}%.${base}`])) as { domain: string }[]).map((r) => r.domain));
      domain = freeSubdomain(label, base, (d) => used.has(d));
    }
    if (!domain) return undefined;
    const result = await putLive({ domain, lookId, owner });
    if (!result.ok) {
      console.info(`[hosting] chosen look ${lookId}: not put live on ${domain} (${result.error})`);
      return undefined;
    }
    return { domain, url: `https://${domain}/` };
  } catch (error) {
    console.info(`[hosting] chosen look ${lookId}: could not be put live (${error instanceof Error ? error.message.slice(0, 120) : "error"})`);
    return undefined;
  }
}

/**
 * r73: the folder of a site that is live here, as the small file interface the portal publishes through. Every
 * path is checked to be inside that one folder. The portal's "backup before publish" copies are kept in the
 * database only: a backup folder inside a web root would be served to the public.
 */
export async function diskFsFor(domainInput: string): Promise<{ root: string; fs: { list(dir: string): Promise<{ name: string; type: "d" | "-" }[]>; mkdir(dir: string, recursive?: boolean): Promise<void>; get(file: string): Promise<Buffer | undefined>; put(file: string, data: Buffer): Promise<void> } } | undefined> {
  const domain = cleanDomain(domainInput);
  if (!domain || !(await isHosted(domain))) return undefined;
  const root = resolve(hostedDir(), domain);
  const inside = (p: string) => {
    const full = resolve(p);
    if (full !== root && !full.startsWith(root + sep)) throw new Error("outside the site's folder");
    return full;
  };
  const skip = (p: string) => p.includes(`${sep}.reimago-backup`);
  return {
    root,
    fs: {
      async list(dir) {
        const entries = await readdir(inside(dir), { withFileTypes: true }).catch(() => []);
        return entries.filter((e) => !e.name.startsWith(".")).map((e) => ({ name: e.name, type: e.isDirectory() ? ("d" as const) : ("-" as const) }));
      },
      async mkdir(dir) {
        if (skip(resolve(dir))) return;
        await mkdir(inside(dir), { recursive: true });
      },
      async get(file) {
        return readFile(inside(file)).catch(() => undefined);
      },
      async put(file, data) {
        const full = inside(file);
        if (skip(full)) return;
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, data);
      },
    },
  };
}

/** The free address under this install's own domain that a look is live on, if any. */
export async function freeAddressOf(lookId: string): Promise<string> {
  const base = baseDomain();
  if (!base || !/^[a-f0-9]{16}$/.test(lookId)) return "";
  const sql = await table();
  const rows = (await sql.query("select domain from hosted_sites where look_id = $1 and status = 'live' and domain like $2 order by created_at limit 1", [lookId, `%.${base}`])) as { domain: string }[];
  return rows[0]?.domain ?? "";
}

/**
 * r73: a site that is live on its free address moves onto a bought name. The files as they are now (with any
 * changes the customer made since) are copied to the new name, and the free address becomes a pointer to the
 * same folder, so both show the same site from then on. When there is no free address the look is put live fresh.
 */
export async function moveToDomain(input: { lookId: string; domain: string; owner?: string }): Promise<{ ok: true; site: HostedSite; moved: boolean } | { ok: false; error: string }> {
  const domain = cleanDomain(input.domain);
  if (!domain) return { ok: false, error: "That is not a domain name." };
  const free = await freeAddressOf(input.lookId);
  if (!free || free === domain) {
    const put = await putLive({ domain, lookId: input.lookId, owner: input.owner });
    return put.ok ? { ...put, moved: false } : put;
  }
  const from = join(hostedDir(), free);
  const to = join(hostedDir(), domain);
  try {
    const st = await lstat(from);
    if (st.isSymbolicLink()) throw new Error("the free address already points at another name");
    await rm(to, { recursive: true, force: true });
    await cp(from, to, { recursive: true });
    const old = join(hostedDir(), `.old-${free}-${Date.now()}`);
    await rename(from, old);
    await symlink(domain, from);
    await rm(old, { recursive: true, force: true }).catch(() => undefined);
  } catch (error) {
    console.info(`[hosting] ${domain}: could not take over from ${free} (${error instanceof Error ? error.message.slice(0, 120) : "error"}); putting the look live fresh`);
    const put = await putLive({ domain, lookId: input.lookId, owner: input.owner });
    return put.ok ? { ...put, moved: false } : put;
  }
  const sql = await table();
  const files = (await sql.query("select files from hosted_sites where domain = $1", [free])) as { files: number }[];
  const rows = (await sql.query(
    `insert into hosted_sites (domain, look_id, owner, status, files, note) values ($1, $2, $3, 'live', $4, $5)
     on conflict (domain) do update set look_id = excluded.look_id, owner = excluded.owner, status = 'live', files = excluded.files, note = excluded.note, updated_at = now()
     returning *`,
    [domain, input.lookId, input.owner || "house", Number(files[0]?.files ?? 0), `moved from ${free}`],
  )) as Record<string, unknown>[];
  await sql.query("update hosted_sites set note = $2, updated_at = now() where domain = $1", [free, `shows ${domain}`]);
  console.info(`[hosting] ${domain}: live, taken over from ${free} (the free address now shows the same folder)`);
  return { ok: true, site: row(rows[0]!), moved: true };
}
