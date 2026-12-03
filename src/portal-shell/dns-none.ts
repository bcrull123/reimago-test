import type { DnsChange, DnsProvider, DnsRecord } from "./dns.ts";

/** Default production adapter: no provider is plugged in yet. */
export const noneDnsProvider: DnsProvider = {
  id: "none",
  connected: false,
  label: "DNS is not connected yet",
  async listRecords(): Promise<DnsRecord[]> {
    return [];
  },
  async apply(_change: DnsChange) {
    return { ok: false as const, error: "DNS is not connected yet. A provider (Webhero or the ONEsite domains API) will be wired in later." };
  },
};
