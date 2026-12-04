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
  "previewCustomPages",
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
  if (name === "previewFinish") kinds.push("chosen");
  return kinds;
}

/** Steps that start a new redesign: these are refused at the hard cap. */
export const STARTS_REDESIGN = new Set<RelayedName>(["previewRead", "previewFromBrief"]);

/** Header names the reseller sends with each relayed call (visitor facts, never secrets). No product brand in them. */
export const RELAY_HEADERS = {
  visitorIp: "x-wl-visitor-ip",
  userAgent: "x-wl-visitor-ua",
  country: "x-wl-visitor-country",
  publicBase: "x-wl-public-base",
  build: "x-wl-build",
} as const;

/** The pre-rename header names. The master still reads these so an older reseller deployment keeps working. */
export const LEGACY_RELAY_HEADERS: Record<keyof typeof RELAY_HEADERS, string> = {
  visitorIp: "x-reimago-visitor-ip",
  userAgent: "x-reimago-visitor-ua",
  country: "x-reimago-visitor-country",
  publicBase: "x-reimago-public-base",
  build: "x-reimago-build",
};

/** Master side: read one relay header, the current name first and the pre-rename name second. */
export function relayHeader(headers: { get(name: string): string | null }, key: keyof typeof RELAY_HEADERS): string | null {
  return headers.get(RELAY_HEADERS[key]) ?? headers.get(LEGACY_RELAY_HEADERS[key]);
}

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
