/**
 * Round 78 — a customer adding a site they host somewhere else, and its server details (the pure checks).
 *
 * Bob (5 Dec 2026): "Add FTP data… a button on the site bar when you pick a site, only for those [who] don't
 * host with us… I am going to sign up rocketsalsa from inside my panel and add the FTP there."
 *
 * The engine connects to the server the customer names, so that name is checked first: it must be a real public
 * host, never this server, a private network address or a bare name, or the form could be used to poke at
 * machines only this server can reach.
 */
export function cleanSiteDomain(input: unknown): string {
  const d = String(input ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  return /^(?=.{4,120}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(d) ? d : "";
}

/** True for an address that is not on the public internet (loopback, private, link-local, carrier NAT, multicast, unspecified). */
export function privateAddress(ip: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return true;
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v6 = ip.trim().toLowerCase();
  if (!v6.includes(":")) return true;
  if (v6 === "::" || v6 === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return privateAddress(mapped[1]!);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v6);
}

export type FtpInput = { host: string; port: number; username: string; password: string; web_root: string };

/** The typed server details, tidied, or what is wrong with them in words. */
/** r90: `keepSaved` lets the password be left empty when one is already stored: the saved one is kept and used. */
export function cleanFtp(body: Record<string, unknown>, keepSaved = false): { ok: true; data: FtpInput; keep?: boolean } | { ok: false; error: string } {
  const host = String(body.host ?? "").trim().toLowerCase().replace(/^s?ftp:\/\//, "").replace(/[/:].*$/, "");
  if (!/^(?=.{4,120}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(host) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { ok: false, error: "Type the server name your host gave you, like sftp.yourhost.com." };
  const port = Number(body.port ?? 22) || 22;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: "The port is a number, usually 22." };
  const username = String(body.username ?? "").trim().slice(0, 80);
  if (!username) return { ok: false, error: "Type the username for the server." };
  const password = typeof body.password === "string" ? body.password : "";
  const keep = keepSaved && !password;
  if ((!password && !keep) || password.length > 200) return { ok: false, error: "Type the password for the server." };
  let web_root = String(body.web_root ?? "").trim() || "/public_html";
  if (!web_root.startsWith("/")) web_root = `/${web_root}`;
  if (web_root.includes("..") || web_root.length > 200) return { ok: false, error: "The folder should look like /public_html." };
  return { ok: true, ...(keep ? { keep: true } : {}), data: { host, port, username, password, web_root: web_root.replace(/\/+$/, "") || "/" } };
}
