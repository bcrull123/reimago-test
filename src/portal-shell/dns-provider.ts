/**
 * Choose the DNS adapter. Production default is "not connected".
 * Set DNS_PROVIDER=memory only on a local test sidecar (not a new production secret).
 * A future Webhero or ONEsite adapter is plugged in here — one file.
 */
import { env } from "@/lib/env.server";
import type { DnsProvider } from "./dns.ts";
import { createMemoryDnsProvider } from "./dns-memory.ts";
import { noneDnsProvider } from "./dns-none.ts";

let override: DnsProvider | undefined;
const sharedMemory = createMemoryDnsProvider();

export function resolveDnsProvider(): DnsProvider {
  if (override) return override;
  const name = (env("DNS_PROVIDER") ?? "").trim().toLowerCase();
  if (name === "memory") return sharedMemory;
  return noneDnsProvider;
}

/** Tests only: swap the adapter, or pass null to restore. */
export function setDnsProviderForTests(provider: DnsProvider | null): void {
  override = provider ?? undefined;
}
