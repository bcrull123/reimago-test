/**
 * Round 78 — where a customer-named server really is (see own-sites.ts). The name is looked up and every address
 * it has must be on the public internet and must not be this server; the connection is then made to that address,
 * not to the name, so the answer cannot change between the check and the connection.
 */
import { lookup } from "node:dns/promises";
import { privateAddress } from "./own-sites.ts";

export async function publicIp(host: string): Promise<{ ok: true; ip: string } | { ok: false; error: string }> {
  const refuse = { ok: false as const, error: "That server cannot be used. Type the server name your web host gave you." };
  try {
    const found = await lookup(host, { all: true, verbatim: true });
    if (!found.length) return { ok: false, error: "We could not find that server. Check the name for typing mistakes." };
    const own = (process.env.HOSTED_SERVER_IP ?? "").trim();
    if (found.some((a) => privateAddress(a.address) || (own && a.address === own))) return refuse;
    const first = found.find((a) => a.family === 4) ?? found[0]!;
    return { ok: true, ip: first.address };
  } catch {
    return { ok: false, error: "We could not find that server. Check the name for typing mistakes." };
  }
}
