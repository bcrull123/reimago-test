/**
 * Round 18 — the server steps a reseller deployment sends to the master (by name). Everything that spends a key
 * (AI, Firecrawl, Serper, domain token, email webhook) or stores data (looks, leads, pictures) is here.
 * Not relayed: the admin and /setup gates (a reseller has no admin), thumbnail log lines, platform helpers.
 */
export const RELAYED = [
  "previewRead",
  "previewFromBrief",
  "previewDirections",
  "previewLook",
  "previewImagine",
  "previewCustom",
  "previewRefine",
  "previewRetryAi",
  "previewFinish",
  "savePreviewPicture",
  "previewUploadLogo",
  "previewUploadPhotos",
  "previewMakeLogos",
  "renderAverage",
  "recordRenderTime",
  "checkSiteReachable",
  "domainIdeas",
  "domainCheckTyped",
  "checkDomainName",
  "selectDomain",
  "suggestCreateStep",
  "sendLeadEmail",
  "saveLead",
  "notifyReplyWebhook",
  "logSubmit",
  "submitLeadDelivery",
] as const;

export type RelayedName = (typeof RELAYED)[number];

export const isRelayedName = (name: string): name is RelayedName => (RELAYED as readonly string[]).includes(name);

/** Usage kinds a call counts toward (per site per month). */
export function usageKinds(name: RelayedName): string[] {
  const kinds = ["calls"];
  if (name === "previewRead" || name === "previewFromBrief") kinds.push("redesigns");
  if (name === "previewRefine") kinds.push("refines");
  if (name === "saveLead") kinds.push("leads");
  return kinds;
}

/** Steps that start a new redesign: these are refused at the hard cap. */
export const STARTS_REDESIGN = new Set<RelayedName>(["previewRead", "previewFromBrief"]);

/** Header names the reseller sends with each relayed call (visitor facts, never secrets). */
export const RELAY_HEADERS = {
  visitorIp: "x-reimago-visitor-ip",
  userAgent: "x-reimago-visitor-ua",
  country: "x-reimago-visitor-country",
  publicBase: "x-reimago-public-base",
  build: "x-reimago-build",
} as const;

/**
 * The master runs each relayed step's validator again, so the reseller must send the step's ORIGINAL input shape.
 * Most validators return the same shape they accept; these three don't, so their validated data is turned back
 * into input form here (pure; covered by reseller.test.ts).
 */
export function relayInput(name: RelayedName, data: unknown): unknown {
  const d = (data ?? {}) as Record<string, unknown>;
  if (name === "saveLead") return { ...((d.raw as Record<string, unknown>) ?? {}), gotcha: typeof d.gotcha === "string" ? d.gotcha : "" };
  if (name === "previewUploadLogo") return { image: `data:${String(d.type)};base64,${String(d.b64)}` };
  if (name === "previewUploadPhotos") {
    const images = Array.isArray(d.images) ? (d.images as { type?: unknown; b64?: unknown }[]) : [];
    return { images: images.map((i) => `data:${String(i.type)};base64,${String(i.b64)}`) };
  }
  return data;
}
