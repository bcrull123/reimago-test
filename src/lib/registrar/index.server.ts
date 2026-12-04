/**
 * Round 42 — the registrar slot: ONE place that decides which company answers "is this domain free?".
 *
 *   REGISTRAR=openprovider   the wholesale registrar (registrar/openprovider.server.ts)
 *   REGISTRAR=webhero        WebHero's LogicBoxes proxy (logicboxes.server.ts), as before r42
 *
 * With REGISTRAR unset: Openprovider when its login is set on this install, otherwise WebHero. So an install
 * that has only ever had the WebHero token keeps working exactly as before.
 * Both answer in the same shape (DomainOffer), so nothing above this file knows which one is in use.
 */
import { env } from "../env.server.ts";
import type { DomainOffer } from "../logicboxes-types.ts";
import { openproviderConfigured } from "./openprovider.server.ts";

export type RegistrarName = "openprovider" | "webhero";

export function registrarName(): RegistrarName {
  const set = env("REGISTRAR")?.toLowerCase();
  if (set === "openprovider" || set === "webhero") return set;
  return openproviderConfigured() ? "openprovider" : "webhero";
}

/** Read-only availability for specific names. Throws the plain reason when the registrar cannot be asked. */
export async function registrarCheckList(domains: string[], options: { timeoutMs?: number; attempts?: number } = {}): Promise<DomainOffer[]> {
  if (registrarName() === "openprovider") {
    const { openproviderCheckList } = await import("./openprovider.server.ts");
    return openproviderCheckList(domains, { timeoutMs: options.timeoutMs });
  }
  const { checkDomainList } = await import("../logicboxes.server.ts");
  return checkDomainList(domains, options);
}
