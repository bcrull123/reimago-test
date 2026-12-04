/**
 * Round 18 — MASTER side: the server function behind each relayed name. Calling a TanStack Start server function
 * from server code runs its validator and handler in-process (no HTTP), so a relayed call is checked exactly like
 * a browser call. On the master WL_MASTER_URL is unset, so the handler's relay check falls through to local work.
 */
import type { RelayedName } from "./relayed-names.ts";

type AnyFn = (opts: { data: unknown }) => Promise<unknown>;

export async function relayedFunction(name: RelayedName): Promise<AnyFn> {
  switch (name) {
    case "previewRead":
    case "previewFromBrief":
    case "previewDirections":
    case "previewLook":
    case "previewImagine":
    case "previewCustom":
    case "previewCustomPages":
    case "previewRefine":
    case "previewRetryAi":
    case "previewFinish":
    case "savePreviewPicture":
    case "previewUploadLogo":
    case "previewUploadPhotos":
    case "previewMakeLogos":
    case "renderAverage":
    case "recordRenderTime":
    case "checkSiteReachable":
      return (await import("../preview.functions.ts"))[name] as unknown as AnyFn;
    case "domainIdeas":
    case "domainCheckTyped":
      return (await import("../domain-pick.functions.ts"))[name] as unknown as AnyFn;
    case "checkDomainName":
    case "selectDomain":
    case "suggestCreateStep":
      return (await import("../reimagine.functions.ts"))[name] as unknown as AnyFn;
    case "sendLeadEmail":
      return (await import("../lead.functions.ts")).sendLeadEmail as unknown as AnyFn;
    case "saveLead":
      return (await import("../leads.functions.ts")).saveLead as unknown as AnyFn;
    case "notifyReplyWebhook":
    case "logSubmit":
      return (await import("../reply-webhook.functions.ts"))[name] as unknown as AnyFn;
    case "submitLeadDelivery":
      return (await import("../formcarry.functions.ts")).submitLeadDelivery as unknown as AnyFn;
  }
}
