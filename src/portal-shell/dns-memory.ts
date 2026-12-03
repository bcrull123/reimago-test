/**
 * In-memory DNS adapter for tests and screenshots. Not used in production
 * unless DNS_PROVIDER=memory is set on a local sidecar.
 */
import { isSensitiveDelete, validateDnsRecord, type DnsChange, type DnsProvider, type DnsRecord } from "./dns.ts";

function newId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function createMemoryDnsProvider(seed: DnsRecord[] = []): DnsProvider {
  const byZone = new Map<string, DnsRecord[]>();
  for (const rec of seed) {
    const list = byZone.get(rec.zone) ?? [];
    list.push({ ...rec });
    byZone.set(rec.zone, list);
  }
  const provider: DnsProvider = {
    id: "memory",
    connected: true,
    label: "Mock DNS (tests only)",
    async listRecords(zone: string) {
      return [...(byZone.get(zone.toLowerCase()) ?? [])];
    },
    async apply(change: DnsChange) {
      const zone = change.zone.trim().toLowerCase();
      const list = byZone.get(zone) ?? [];
      if (change.op === "add") {
        const checked = validateDnsRecord(change);
        if (!checked.ok) return checked;
        const rec: DnsRecord = { ...checked.record, id: newId() };
        list.push(rec);
        byZone.set(zone, list);
        return { ok: true as const, records: [...list] };
      }
      const current = list.find((r) => r.id === change.id);
      if (!current) return { ok: false as const, error: "That record was not found." };
      if (change.op === "delete") {
        if (isSensitiveDelete(current) && !change.confirmSensitive) {
          return { ok: false as const, error: "Deleting an MX, NS, or apex record needs an extra confirmation.", needsConfirm: true };
        }
        const next = list.filter((r) => r.id !== change.id);
        byZone.set(zone, next);
        return { ok: true as const, records: next };
      }
      const checked = validateDnsRecord({
        zone,
        name: change.name ?? current.name,
        type: change.type ?? current.type,
        value: change.value ?? current.value,
        ttl: change.ttl ?? current.ttl,
        priority: change.priority ?? current.priority,
      });
      if (!checked.ok) return checked;
      const next = list.map((r) => (r.id === change.id ? { ...checked.record, id: r.id } : r));
      byZone.set(zone, next);
      return { ok: true as const, records: next };
    },
  };
  return provider;
}

/** Populate a zone with harmless documentation records when it is empty (sidecar shots). */
export async function seedDemoDnsZone(provider: DnsProvider, zone: string): Promise<void> {
  const have = await provider.listRecords(zone);
  if (have.length) return;
  const adds: Parameters<DnsProvider["apply"]>[0][] = [
    { op: "add", zone, name: "@", type: "A", value: "203.0.113.10", ttl: 3600 },
    { op: "add", zone, name: "www", type: "CNAME", value: `${zone}.`, ttl: 3600 },
    { op: "add", zone, name: "@", type: "MX", value: `10 mail.${zone}`, ttl: 3600, priority: 10 },
    { op: "add", zone, name: "ns1", type: "NS", value: `ns1.${zone}`, ttl: 86400 },
  ];
  for (const change of adds) await provider.apply(change);
}
