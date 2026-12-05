/**
 * Round 84 — the working copy of a site hosted elsewhere (pure parts).
 *
 * Bob (5 Dec 2026): "bring that site into a temp directory that they can apply the new design to, and then
 * modify from there." The customer's whole existing site is copied to this server, the new design goes on top,
 * the result is live on a temporary address and is changed with the builder like any site here. When they are
 * happy, one button backs the old site up into a folder on their own server and uploads the working copy.
 * Nothing on their server is ever deleted.
 */
import { subdomainLabel } from "../hosting/hosted.ts";

export const COPY_MAX_FILES = 3000;
export const COPY_MAX_BYTES = 500_000_000;
export const COPY_MAX_ONE_FILE = 100_000_000;
/** What the builder is given to work with: pages and style sheets, not every picture. */
export const EDIT_MAX_FILES = 400;
export const EDIT_MAX_BYTES = 25_000_000;
export const EDIT_MAX_ONE_FILE = 1_000_000;

export type CopyStatus = "copying" | "ready" | "pushing" | "live" | "failed";

/** "rocketsalsa.com" → "rocketsalsa-new" (the temporary address is that, under the install's own domain). */
export function workingLabel(domain: string): string {
  const base = subdomainLabel(domain) || subdomainLabel(domain.replace(/\./g, "-"));
  return base ? `${base.slice(0, 34)}-new` : "";
}

/** Folders and files on the customer's server that are never copied (and so never touched). */
export function skipRemote(name: string, isDir: boolean): boolean {
  const n = name.toLowerCase();
  if (n.startsWith(".")) return true; // .htaccess, .well-known, .git: left exactly as they are
  if (isDir) return n.startsWith("_backup-") || ["cgi-bin", "mail", "email", "tmp", "log", "logs", "node_modules"].includes(n);
  return /\.(php\d?|phtml|cgi|pl|py|rb|asp|aspx|jsp|sh|exe|sql|bak|log)$/.test(n) || n === "error_log";
}

/** A site made by a program on its server (WordPress and the like) cannot be restyled from its files. */
export function needsItsServer(topLevel: string[]): string {
  const names = new Set(topLevel.map((n) => n.toLowerCase()));
  if (names.has("wp-config.php") || names.has("wp-content") || names.has("wp-includes")) return "WordPress";
  if (names.has("index.php") && !names.has("index.html") && !names.has("index.htm")) return "a program on its server (PHP)";
  return "";
}

export const isPagePath = (path: string) => /\.html?$/i.test(path);
export const isEditablePath = (path: string) => /\.(html?|css)$/i.test(path);

/** Old pages the new design has no page for: they are kept as they were. */
export function keptPages(oldPaths: string[], newPaths: string[]): string[] {
  const have = new Set(newPaths.map((p) => p.toLowerCase()));
  return oldPaths.filter((p) => isPagePath(p) && !have.has(p.toLowerCase())).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

/** "_backup-2026-12-05-0945": the folder on the customer's server that holds their old site. */
export function backupFolderName(at: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `_backup-${at.getUTCFullYear()}-${p(at.getUTCMonth() + 1)}-${p(at.getUTCDate())}-${p(at.getUTCHours())}${p(at.getUTCMinutes())}`;
}

/** Which files to upload: new ones, and ones that differ from what is on the customer's server now. */
export function toUpload(current: Record<string, string>, onServer: Record<string, string>): string[] {
  return Object.keys(current).filter((p) => current[p] !== onServer[p]).sort();
}

/** One plain sentence for the customer about where a copy stands. */
export function copyHeadline(status: CopyStatus, target: string): string {
  if (status === "copying") return `Making a working copy of ${target}.`;
  if (status === "ready") return `This is a working copy of ${target}. The live site has not been touched.`;
  if (status === "pushing") return `Putting the working copy live on ${target}.`;
  if (status === "live") return `This working copy is live on ${target}.`;
  return `The working copy of ${target} could not be finished.`;
}

/**
 * r88 (Bob, 5 Dec 2026: "it should only show designs if they use the automatic design builder, not other sites
 * they have"): a design may go on a site only when the design builder made it from that same site. A look built
 * for another business carries that business's words and pictures.
 */
const bare = (host: string) => host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
export function designFits(design: { mode?: string; sourceUrl?: string; host?: string }, domain: string): boolean {
  if (design.mode !== "reimagine") return false;
  const want = bare(domain);
  if (!want) return false;
  return bare(design.sourceUrl ?? "") === want || bare(design.host ?? "") === want;
}
