/**
 * Publish / rollback a versioned file set over SFTP, and a conservative import
 * (download the web root into a new version) when that is safe and small.
 */
import { credKeyFrom, decryptSecret } from "./crypto.ts";
import { env } from "@/lib/env.server";
import { changedPaths, filesByPath } from "./export.ts";
import { backupBeforePublish, connectSftp, isForbiddenPath, memoryFs, planPublish, testConnection, uploadChanged, type HostingTarget, type RemoteFs } from "./sftp.ts";
import { credKeyProblem } from "./auth.server.ts";
import { getCustomer, getVersion, latestVersion, listVersions, loadFiles, saveVersion, updateRequest, writeAudit } from "./db.server.ts";
import type { PortalFile } from "./types.ts";

function hostingOf(customer: { host: string; port: number; username: string; web_root: string; password_cipher: string }, passwordOverride?: string): HostingTarget | { error: string } {
  const password = passwordOverride || (() => {
    const problem = credKeyProblem();
    if (problem) return "";
    const key = credKeyFrom(env("SITE_CRED_KEY"));
    if (!key || !customer.password_cipher) return "";
    return decryptSecret(customer.password_cipher, key) ?? "";
  })();
  if (!customer.host || !customer.username || !password) return { error: "Hosting details are incomplete. Add the host, username and password in the admin Customers screen." };
  return { host: customer.host, port: customer.port || 22, username: customer.username, password, webRoot: customer.web_root || "/public_html" };
}

export async function testCustomerConnection(customerId: string, passwordOverride?: string): Promise<{ ok: true; entries: string[] } | { ok: false; error: string }> {
  const customer = await getCustomer(customerId);
  if (!customer) return { ok: false, error: "No such customer." };
  const target = hostingOf(customer, passwordOverride);
  if ("error" in target) return { ok: false, error: target.error };
  return testConnection(target);
}

export async function publishVersion(opts: {
  customerId: string;
  versionId: string;
  requestId?: string;
  fs?: RemoteFs; // tests inject a fake
  onlyChanged?: boolean;
}): Promise<{ ok: true; uploaded: string[]; backupN: number; liveOk?: boolean } | { ok: false; error: string }> {
  const customer = await getCustomer(opts.customerId);
  if (!customer) return { ok: false, error: "No such customer." };
  const ver = await getVersion(opts.versionId);
  if (!ver || ver.customer_id !== opts.customerId) return { ok: false, error: "No such version." };
  const files = await loadFiles(opts.versionId);
  if (!files.length) return { ok: false, error: "That version has no files." };
  let only: string[] | undefined;
  if (opts.onlyChanged !== false) {
    const published = await latestVersion(opts.customerId, "published");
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
  if (!fs) {
    const target = hostingOf(customer);
    if ("error" in target) return { ok: false, error: target.error };
    try {
      fs = await connectSftp(target);
      opened = true;
    } catch {
      return { ok: false, error: "Could not connect to the host over SFTP." };
    }
  }
  try {
    const root = customer.web_root || "/public_html";
    const versions = await listVersions(opts.customerId);
    const backupN = Math.max(0, ...versions.map((v) => v.n)) + 1;
    const backup = await backupBeforePublish(fs, root, plan.backup.map((b) => b.path), backupN);
    if (backup.files.length) await saveVersion(opts.customerId, "backup", `Backup taken before publishing version ${ver.n}.`, backup.files);
    const { uploaded } = await uploadChanged(fs, root, plan.upload);
    await saveVersion(opts.customerId, "published", ver.summary || `Published version ${ver.n}.`, files, ver.site_json);
    if (opts.requestId) await updateRequest(opts.requestId, { status: "published", published_version_id: opts.versionId });
    await writeAudit(opts.customerId, "customer", "publish", `v${ver.n} ${uploaded.length} files`);
    let liveOk: boolean | undefined;
    if (customer.live_domain) {
      try {
        const url = `https://${customer.live_domain.replace(/^https?:\/\//, "")}/`;
        const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(15_000), redirect: "follow", headers: { "user-agent": "ReimagoPortal/1.0" } });
        liveOk = res.ok;
      } catch {
        liveOk = false;
      }
    }
    return { ok: true, uploaded, backupN, liveOk };
  } finally {
    if (opened) await fs.end?.().catch(() => undefined);
  }
}

export async function rollbackTo(opts: { customerId: string; versionId: string; fs?: RemoteFs }): Promise<{ ok: true; uploaded: string[]; backupN: number } | { ok: false; error: string }> {
  return publishVersion({ ...opts, onlyChanged: false });
}

const IMPORT_MAX_FILES = 80;
const IMPORT_MAX_BYTES = 8_000_000;
const IMPORT_OK = /\.(html?|css|js|jpe?g|png|webp|gif|svg|ico|txt|xml|woff2?|ttf)$/i;

/** Conservative SFTP import of the web root into a new version. Skips forbidden paths and caps size. */
export async function importFromHost(customerId: string, fs?: RemoteFs): Promise<{ ok: true; versionId: string; files: number } | { ok: false; error: string }> {
  const customer = await getCustomer(customerId);
  if (!customer) return { ok: false, error: "No such customer." };
  let remote = fs;
  let opened = false;
  if (!remote) {
    const target = hostingOf(customer);
    if ("error" in target) return { ok: false, error: target.error };
    try {
      remote = await connectSftp(target);
      opened = true;
    } catch {
      return { ok: false, error: "Could not connect to the host over SFTP." };
    }
  }
  try {
    const root = customer.web_root || "/public_html";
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
        files.push({ path, type: "application/octet-stream", bytes, sha256: (await import("./crypto.ts")).fileSha256(bytes) });
        if (files.length >= IMPORT_MAX_FILES) return;
      }
    };
    await walk("");
    if (!files.length) return { ok: false, error: "No safe files were found in the web root." };
    const ver = await saveVersion(customerId, "import", `Imported ${files.length} files from the host.`, files);
    await writeAudit(customerId, "admin", "import", `${files.length} files`);
    return { ok: true, versionId: ver.id, files: files.length };
  } finally {
    if (opened) await remote?.end?.().catch(() => undefined);
  }
}

export { memoryFs, filesByPath };
