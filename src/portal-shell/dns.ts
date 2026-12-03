/**
 * Round 25 — DNS provider adapter. The live source is not chosen yet (Webhero
 * or the ONEsite domains API). Default is "not connected". Tests and screenshots
 * use the in-memory adapter. Wiring a real provider is one file that implements
 * DnsProvider and is selected in resolveDnsProvider().
 *
 * Records are only ever shown or changed for domains the signed-in user owns.
 */
export const DNS_TYPES = ["A", "AAAA", "CNAME", "MX", "TXT", "NS", "SRV", "CAA"] as const;
export type DnsType = (typeof DNS_TYPES)[number];

export type DnsRecord = {
  id: string;
  zone: string;
  name: string;
  type: DnsType;
  value: string;
  ttl: number;
  priority?: number;
};

export type DnsChange =
  | { op: "add"; zone: string; name: string; type: DnsType; value: string; ttl?: number; priority?: number }
  | { op: "update"; zone: string; id: string; name?: string; type?: DnsType; value?: string; ttl?: number; priority?: number }
  | { op: "delete"; zone: string; id: string; confirmSensitive?: boolean };

export type DnsProvider = {
  /** Stable id, e.g. "none" | "memory" | "webhero" | "onesite". */
  id: string;
  connected: boolean;
  label: string;
  listRecords(zone: string): Promise<DnsRecord[]>;
  apply(change: DnsChange): Promise<{ ok: true; records: DnsRecord[] } | { ok: false; error: string; needsConfirm?: boolean }>;
};

const HOST = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])\.?$/i;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;
const IPV6 = /^[0-9a-f:]+$/i;

export function normalizeRecordName(name: string, zone: string): string {
  const n = name.trim().replace(/\.$/, "").toLowerCase();
  const z = zone.trim().replace(/\.$/, "").toLowerCase();
  if (!n || n === "@" || n === z) return "@";
  if (n.endsWith(`.${z}`)) return n.slice(0, -z.length - 1) || "@";
  return n;
}

export function isApexName(name: string, zone: string): boolean {
  return normalizeRecordName(name, zone) === "@";
}

/** MX, NS, or an apex record (A/AAAA/CNAME/ALIAS at @). Deleting these needs an extra confirm. */
export function isSensitiveDelete(rec: Pick<DnsRecord, "name" | "type" | "zone">): boolean {
  if (rec.type === "MX" || rec.type === "NS") return true;
  return isApexName(rec.name, rec.zone);
}

export function parseDnsType(raw: unknown): DnsType | undefined {
  const t = String(raw ?? "").trim().toUpperCase();
  return (DNS_TYPES as readonly string[]).includes(t) ? (t as DnsType) : undefined;
}

export function validateDnsRecord(input: { zone: string; name: string; type: DnsType; value: string; ttl?: number; priority?: number }): { ok: true; record: Omit<DnsRecord, "id"> } | { ok: false; error: string } {
  const zone = input.zone.trim().replace(/\.$/, "").toLowerCase();
  if (!zone || !HOST.test(zone)) return { ok: false, error: "That domain is not valid." };
  const name = normalizeRecordName(input.name, zone);
  if (name !== "@" && !HOST.test(name.replace(/^\*\./, "x."))) return { ok: false, error: "That record name is not valid." };
  const ttl = Math.min(86_400, Math.max(60, Number(input.ttl) || 3600));
  const type = input.type;
  const value = input.value.trim();
  if (!value || value.length > 2000) return { ok: false, error: "Enter a record value." };
  if (type === "A" && !IPV4.test(value)) return { ok: false, error: "An A record needs an IPv4 address." };
  if (type === "AAAA") {
    if (!IPV6.test(value) || !value.includes(":")) return { ok: false, error: "An AAAA record needs an IPv6 address." };
  }
  if (type === "CNAME") {
    if (!HOST.test(value.replace(/\.$/, ""))) return { ok: false, error: "A CNAME must be a host name." };
    if (name === "@") return { ok: false, error: "A CNAME cannot be set on the apex of the domain." };
  }
  if (type === "MX") {
    const parts = value.split(/\s+/);
    const pri = parts.length === 1 ? Number(input.priority ?? 10) : Number(parts[0]);
    const host = parts.length === 1 ? parts[0]! : parts.slice(1).join(" ");
    if (!Number.isInteger(pri) || pri < 0 || pri > 65_535) return { ok: false, error: "MX priority must be a number from 0 to 65535." };
    if (!HOST.test(host.replace(/\.$/, ""))) return { ok: false, error: "An MX record needs a mail host name." };
    return { ok: true, record: { zone, name, type, value: `${pri} ${host.replace(/\.$/, "")}`, ttl, priority: pri } };
  }
  if (type === "NS" && !HOST.test(value.replace(/\.$/, ""))) return { ok: false, error: "An NS record needs a name-server host." };
  if (type === "CAA" && !/^\d+\s+(issue|issuewild|iodef)\s+\S+/i.test(value)) return { ok: false, error: "A CAA record looks like: 0 issue \"letsencrypt.org\"." };
  if (type === "SRV" && !/^\d+\s+\d+\s+\d+\s+\S+/.test(value)) return { ok: false, error: "An SRV record looks like: 0 5 443 target.example.com." };
  return { ok: true, record: { zone, name, type, value, ttl, priority: type === "MX" ? Number(input.priority ?? 10) : undefined } };
}

/** Domains this user may manage: live domains on sites linked to their customer. */
export function ownedZones(sites: { live_domain?: string }[], extra?: string): string[] {
  const out = new Set<string>();
  for (const s of sites) {
    const d = (s.live_domain ?? "").trim().replace(/^https?:\/\//, "").split("/")[0]!.toLowerCase().replace(/\.$/, "");
    if (d && HOST.test(d) && d.includes(".")) out.add(d);
  }
  const e = (extra ?? "").trim().replace(/^https?:\/\//, "").split("/")[0]!.toLowerCase().replace(/\.$/, "");
  if (e && HOST.test(e) && e.includes(".")) out.add(e);
  return [...out].sort();
}

export function zoneAllowed(zone: string, allowed: string[]): boolean {
  const z = zone.trim().replace(/\.$/, "").toLowerCase();
  return allowed.includes(z);
}
