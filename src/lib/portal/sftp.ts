/**
 * SFTP publish / backup / rollback. Talks to a RemoteFs so tests can use an
 * in-memory fake and production can use ssh2-sftp-client (works on Vercel /
 * Grok Build Node; stay inside the 300s maxDuration budget).
 *
 * Rules: back up files that will be replaced first (numbered versions);
 * upload only changed files; never delete remote files; never touch
 * .htaccess, cgi-bin, or obvious mail/config files; media lives under /media/
 * (some hosts block /img/).
 */
import { posix as pathPosix } from "node:path";
import { FORBIDDEN_REMOTE, type PortalFile } from "./types.ts";
import { fileSha256 } from "./crypto.ts";

export type RemoteEntry = { name: string; type: "d" | "-" };

export type RemoteFs = {
  list(dir: string): Promise<RemoteEntry[]>;
  mkdir(dir: string, recursive?: boolean): Promise<void>;
  get(file: string): Promise<Buffer | undefined>;
  put(file: string, data: Buffer): Promise<void>;
  end?(): Promise<void>;
};

export type HostingTarget = {
  host: string;
  port: number;
  username: string;
  password: string;
  webRoot: string;
};

const FORBIDDEN_RE = /(?:^|\/)(?:\.htaccess|\.htpasswd|cgi-bin)(?:\/|$)/i;
const MAIL_RE = /(?:^|\/)(?:email|mail|webmail|horde|roundcube|squirrelmail)(?:\/|$)/i;

export function joinRoot(root: string, rel: string): string {
  const r = root.replace(/\/+$/, "") || "/";
  const p = rel.replace(/^\/+/, "");
  return pathPosix.join(r, p);
}

// path.posix.join
function join(root: string, rel: string): string {
  const r = (root || "/").replace(/\/+$/, "") || "/";
  const p = rel.replace(/^\/+/, "");
  if (!p) return r;
  return `${r}/${p}`.replace(/\/{2,}/g, "/");
}

export function isForbiddenPath(rel: string): boolean {
  const n = rel.replace(/^\/+/, "");
  if (FORBIDDEN_REMOTE.some((f) => n === f || n.startsWith(`${f}/`) || n.includes(`/${f}/`) || n.endsWith(`/${f}`))) return true;
  if (FORBIDDEN_RE.test(n) || MAIL_RE.test(n)) return true;
  if (n.startsWith("img/") || n === "img") return true; // host blocks /img/ — we publish under media/
  return false;
}

export type PublishPlan = {
  upload: PortalFile[];
  backup: { path: string }[];
  skipped: { path: string; reason: string }[];
};

export function planPublish(files: PortalFile[], only?: string[]): PublishPlan {
  const allow = only ? new Set(only) : null;
  const upload: PortalFile[] = [];
  const backup: { path: string }[] = [];
  const skipped: { path: string; reason: string }[] = [];
  for (const f of files) {
    if (allow && !allow.has(f.path)) continue;
    if (isForbiddenPath(f.path)) {
      skipped.push({ path: f.path, reason: "protected path" });
      continue;
    }
    upload.push(f);
    backup.push({ path: f.path });
  }
  return { upload, backup, skipped };
}

export type BackupResult = { version: number; files: PortalFile[] };

export async function backupBeforePublish(fs: RemoteFs, root: string, paths: string[], version: number): Promise<BackupResult> {
  const files: PortalFile[] = [];
  const destRoot = join(root, `.reimago-backup/v${version}`);
  await fs.mkdir(destRoot, true);
  for (const rel of paths) {
    if (isForbiddenPath(rel)) continue;
    const remote = join(root, rel);
    const bytes = await fs.get(remote);
    if (!bytes) continue;
    const dest = join(destRoot, rel);
    await fs.mkdir(parentDir(dest), true);
    await fs.put(dest, bytes);
    files.push({ path: rel, type: "application/octet-stream", bytes, sha256: fileSha256(bytes) });
  }
  return { version, files };
}

function parentDir(p: string): string {
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

export async function uploadChanged(fs: RemoteFs, root: string, files: PortalFile[]): Promise<{ uploaded: string[]; skipped: string[] }> {
  const uploaded: string[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    if (isForbiddenPath(f.path)) {
      skipped.push(f.path);
      continue;
    }
    const dest = join(root, f.path);
    await fs.mkdir(parentDir(dest), true);
    await fs.put(dest, f.bytes);
    uploaded.push(f.path);
  }
  return { uploaded, skipped };
}

export type MemoryFile = { bytes: Buffer };

/** In-memory RemoteFs used by tests (and as the fake SFTP backend). */
export function memoryFs(initial: Record<string, Buffer | string> = {}): RemoteFs & { store: Map<string, Buffer> } {
  const store = new Map<string, Buffer>();
  for (const [k, v] of Object.entries(initial)) store.set(norm(k), typeof v === "string" ? Buffer.from(v) : v);
  const list = async (dir: string): Promise<RemoteEntry[]> => {
    const prefix = norm(dir).replace(/\/+$/, "") + "/";
    const names = new Map<string, RemoteEntry["type"]>();
    for (const key of store.keys()) {
      if (!key.startsWith(prefix) && key !== norm(dir)) continue;
      const rest = key.slice(prefix.length);
      if (!rest) continue;
      const top = rest.split("/")[0]!;
      names.set(top, rest.includes("/") ? "d" : "-");
    }
    return [...names.entries()].map(([name, type]) => ({ name, type }));
  };
  return {
    store,
    list,
    async mkdir(dir: string) {
      // directories are implicit
      void dir;
    },
    async get(file: string) {
      return store.get(norm(file));
    },
    async put(file: string, data: Buffer) {
      store.set(norm(file), Buffer.from(data));
    },
    async end() {},
  };
}

function norm(p: string): string {
  const s = `/${p}`.replace(/\/{2,}/g, "/");
  return s === "/" ? "/" : s.replace(/\/+$/, "");
}

export async function connectSftp(target: HostingTarget, timeoutMs = 20_000): Promise<RemoteFs> {
  const { default: SftpClient } = await import("ssh2-sftp-client");
  const client = new SftpClient();
  await client.connect({
    host: target.host,
    port: target.port || 22,
    username: target.username,
    password: target.password,
    readyTimeout: timeoutMs,
    retries: 1,
    algorithms: undefined,
  });
  return {
    async list(dir: string) {
      const rows = await client.list(dir);
      return rows.map((r) => ({ name: r.name, type: r.type === "d" ? "d" : "-" as const }));
    },
    async mkdir(dir: string, recursive = true) {
      await client.mkdir(dir, recursive);
    },
    async get(file: string) {
      try {
        const buf = await client.get(file);
        return Buffer.isBuffer(buf) ? buf : Buffer.from(buf as ArrayBuffer);
      } catch {
        return undefined;
      }
    },
    async put(file: string, data: Buffer) {
      await client.put(data, file);
    },
    async end() {
      await client.end();
    },
  };
}

export async function testConnection(target: HostingTarget): Promise<{ ok: true; entries: string[] } | { ok: false; error: string }> {
  let fs: RemoteFs | undefined;
  try {
    fs = await connectSftp(target);
    const entries = await fs.list(target.webRoot || "/");
    return { ok: true, entries: entries.map((e) => (e.type === "d" ? `${e.name}/` : e.name)).slice(0, 50) };
  } catch (error) {
    return { ok: false, error: "Could not connect. Check the host, port, username and password." };
  } finally {
    await fs?.end?.().catch(() => undefined);
  }
}

