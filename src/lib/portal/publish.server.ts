/**
 * Publish / rollback a versioned file set over SFTP, and a conservative import
 * (download the web root into a new version) when that is safe and small.
 */
import { credKeyFrom, decryptSecret } from "./crypto.ts";
import { env } from "@/lib/env.server";
import { changedPaths, filesByPath } from "./export.ts";
import { backupBeforePublish, connectSftp, isForbiddenPath, memoryFs, planPublish, testConnection, uploadChanged, type HostingTarget, type RemoteFs } from "./sftp.ts";
import { credKeyProblem } from "./auth.server.ts";
import { assertSiteOwner, getVersion, latestVersion, listVersions, loadFiles, primarySite, saveVersion, updateRequest, writeAudit } from "./db.server.ts";
import type { PortalFile } from "./types.ts";

function hostingOf(site: { host: string; port: number; username: string; web_root: string; password_cipher: string }, passwordOverride?: string): HostingTarget | { error: string } {
  const password = passwordOverride || (() => {
    const problem = credKeyProblem();
    if (problem) return "";
    const key = credKeyFrom(env("SITE_CRED_KEY"));
    if (!key || !site.password_cipher) return "";
    return decryptSecret(site.password_cipher, key) ?? "";
  })();
  if (!site.host || !site.username || !password) return { error: "Hosting details are incomplete. Add the host, username and password in the admin Customers screen." };
  return { host: site.host, port: site.port || 22, username: site.username, password, webRoot: site.web_root || "/public_html" };
}

/**
 * r73: where a site's files go. A site hosted on this install's own server (host = OWN_HOST) is written straight
 * into its folder; any other site is reached over SFTP with its stored login.
 */
export async function openTarget(site: { host: string; port: number; username: string; web_root: string; password_cipher: string; live_domain: string }): Promise<{ fs: RemoteFs; root: string; opened: boolean } | { error: string }> {
  const { OWN_HOST } = await import("@/lib/hosting/hosted");
  if (site.host === OWN_HOST) {
    const disk = await (await import("@/lib/hosting/hosted.server")).diskFsFor(site.live_domain);
    if (!disk) return { error: "This site is not live on our hosting right now, so changes cannot be put on it." };
    return { fs: disk.fs, root: disk.root, opened: false };
  }
  const target = hostingOf(site);
  if ("error" in target) return { error: target.error };
  // r78: the server's name is looked up and checked every time (a customer can type it now), and the connection
  // goes to the address that passed the check.
  const where = await (await import("./own-sites.server.ts")).publicIp(target.host);
  if (!where.ok) return { error: where.error };
  try {
    return { fs: await connectSftp({ ...target, host: where.ip }), root: site.web_root || "/public_html", opened: true };
  } catch {
    return { error: "Could not connect to the host over SFTP." };
  }
}

export async function testCustomerConnection(customerId: string, passwordOverride?: string, siteId?: string): Promise<{ ok: true; entries: string[] } | { ok: false; error: string }> {
  const site = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!site || site.customer_id !== customerId) return { ok: false, error: "No such site." };
  const target = hostingOf(site, passwordOverride);
  if ("error" in target) return { ok: false, error: target.error };
  const where = await (await import("./own-sites.server.ts")).publicIp(target.host);
  if (!where.ok) return { ok: false, error: where.error };
  return testConnection({ ...target, host: where.ip });
}


/** URLs to check after publish: the homepage plus any new/changed pages and media. */
export function liveCheckUrls(domain: string, uploaded: string[]): string[] {
  const host = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!host) return [];
  const urls = [`https://${host}/`];
  for (const path of uploaded) {
    if (path === "index.html") continue;
    if (path.endsWith("/index.html")) urls.push(`https://${host}/${path.slice(0, -"index.html".length)}`);
    else if (path.startsWith("media/")) urls.push(`https://${host}/${path}`);
  }
  return [...new Set(urls)];
}

async function verifyLiveUrls(domain: string, uploaded: string[]): Promise<{ liveOk: boolean; checked: string[] }> {
  const urls = liveCheckUrls(domain, uploaded);
  const checked: string[] = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(15_000), redirect: "follow", headers: { "user-agent": "ReimagoPortal/1.0" } });
      if (!res.ok) return { liveOk: false, checked };
      checked.push(url);
    } catch {
      return { liveOk: false, checked };
    }
  }
  return { liveOk: true, checked };
}

export async function publishVersion(opts: {
  customerId: string;
  versionId: string;
  requestId?: string;
  siteId?: string;
  fs?: RemoteFs; // tests inject a fake
  onlyChanged?: boolean;
}): Promise<{ ok: true; uploaded: string[]; backupN: number; liveOk?: boolean } | { ok: false; error: string }> {
  const ver = await getVersion(opts.versionId);
  if (!ver || ver.customer_id !== opts.customerId) return { ok: false, error: "No such version." };
  const siteId = opts.siteId || ver.site_id;
  const site = siteId ? await assertSiteOwner(siteId, opts.customerId) : await primarySite(opts.customerId);
  if (!site || site.customer_id !== opts.customerId) return { ok: false, error: "That site is not on this account." };
  if (ver.site_id && ver.site_id !== site.id) return { ok: false, error: "No such version." };
  if (site.preview_only && !opts.fs) return { ok: false, error: "This site is preview only until hosting details are added." };
  const files = await loadFiles(opts.versionId);
  if (!files.length) return { ok: false, error: "That version has no files." };
  let only: string[] | undefined;
  if (opts.onlyChanged !== false) {
    const published = await latestVersion(opts.customerId, "published", site.id);
    if (published) {
      const prev = await loadFiles(published.id);
      only = changedPaths(prev, files);
      if (!only.length) only = files.map((f) => f.path); // still re-upload all if hashes match but we were asked to publish
    }
  }
  const plan = planPublish(files, only);
  if (!plan.upload.length) return { ok: false, error: "Nothing safe to upload (protected paths were skipped)." };

  let fs = opts.fs;
  let opened = false;
  let root = site.web_root || "/public_html";
  if (!fs) {
    const target = await openTarget(site);
    if ("error" in target) return { ok: false, error: target.error };
    ({ fs, root, opened } = target);
  }
  try {
    const versions = await listVersions(opts.customerId, site.id);
    const backupN = Math.max(0, ...versions.map((v) => v.n)) + 1;
    const backup = await backupBeforePublish(fs, root, plan.backup.map((b) => b.path), backupN);
    if (backup.files.length) await saveVersion(opts.customerId, "backup", `Backup taken before publishing version ${ver.n}.`, backup.files, undefined, site.id);
    const { uploaded } = await uploadChanged(fs, root, plan.upload);
    await saveVersion(opts.customerId, "published", ver.summary || `Published version ${ver.n}.`, files, ver.site_json, site.id);
    if (opts.requestId) await updateRequest(opts.requestId, { status: "published", published_version_id: opts.versionId });
    await writeAudit(opts.customerId, "customer", "publish", `v${ver.n} ${uploaded.length} files`, "", site.id);
    let liveOk: boolean | undefined;
    if (site.live_domain) {
      const verified = await verifyLiveUrls(site.live_domain, uploaded);
      liveOk = verified.liveOk;
    }
    return { ok: true, uploaded, backupN, liveOk };
  } finally {
    if (opened) await fs.end?.().catch(() => undefined);
  }
}

export async function rollbackTo(opts: { customerId: string; versionId: string; siteId?: string; fs?: RemoteFs }): Promise<{ ok: true; uploaded: string[]; backupN: number } | { ok: false; error: string }> {
  return publishVersion({ ...opts, onlyChanged: false });
}

/** r74: an imported file's type from its name, so a preview of it shows as a page and not as a download. */
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", ico: "image/x-icon", txt: "text/plain; charset=utf-8", xml: "application/xml", pdf: "application/pdf", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf" };
export const typeOf = (path: string) => TYPES[(/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? "").toLowerCase()] ?? "application/octet-stream";

const IMPORT_MAX_FILES = 80;
const IMPORT_MAX_BYTES = 8_000_000;
const IMPORT_OK = /\.(html?|css|js|jpe?g|png|webp|gif|svg|ico|txt|xml|woff2?|ttf)$/i;

/** Conservative SFTP import of the web root into a new version. Skips forbidden paths and caps size. */
export async function importFromHost(customerId: string, fs?: RemoteFs, siteId?: string): Promise<{ ok: true; versionId: string; files: number } | { ok: false; error: string }> {
  const site = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!site || site.customer_id !== customerId) return { ok: false, error: "No such site." };
  let remote = fs;
  let opened = false;
  let root = site.web_root || "/public_html";
  if (!remote) {
    const target = await openTarget(site);
    if ("error" in target) return { ok: false, error: target.error };
    ({ fs: remote, root, opened } = target);
  }
  try {
    const files: PortalFile[] = [];
    let total = 0;
    const walk = async (rel: string) => {
      if (files.length >= IMPORT_MAX_FILES || total >= IMPORT_MAX_BYTES) return;
      const dir = rel ? `${root.replace(/\/+$/, "")}/${rel}` : root;
      const entries = await remote!.list(dir).catch(() => []);
      for (const e of entries) {
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (isForbiddenPath(path) || path.startsWith(".reimago-backup")) continue;
        if (e.type === "d") {
          if (["cgi-bin", "mail", "email", "tmp", "log", "logs"].includes(e.name.toLowerCase())) continue;
          await walk(path);
          continue;
        }
        if (!IMPORT_OK.test(e.name) && !path.startsWith("media/")) continue;
        const bytes = await remote!.get(`${root.replace(/\/+$/, "")}/${path}`);
        if (!bytes) continue;
        if (total + bytes.length > IMPORT_MAX_BYTES) return;
        total += bytes.length;
        files.push({ path, type: typeOf(path), bytes, sha256: (await import("./crypto.ts")).fileSha256(bytes) });
        if (files.length >= IMPORT_MAX_FILES) return;
      }
    };
    await walk("");
    if (!files.length) return { ok: false, error: "No safe files were found in the web root." };
    const ver = await saveVersion(customerId, "import", `Imported ${files.length} files from the host.`, files, undefined, site.id);
    await writeAudit(customerId, "admin", "import", `${files.length} files`, "", site.id);
    return { ok: true, versionId: ver.id, files: files.length };
  } finally {
    if (opened) await remote?.end?.().catch(() => undefined);
  }
}

export { memoryFs, filesByPath };

/** r78: try server details a customer just typed, before anything is saved. Lists the folder to prove they work. */
export async function tryServer(input: { host: string; port: number; username: string; password: string; web_root: string }): Promise<{ ok: true; entries: string[] } | { ok: false; error: string }> {
  const where = await (await import("./own-sites.server.ts")).publicIp(input.host);
  if (!where.ok) return { ok: false, error: where.error };
  return testConnection({ host: where.ip, port: input.port, username: input.username, password: input.password, webRoot: input.web_root } as HostingTarget);
}
