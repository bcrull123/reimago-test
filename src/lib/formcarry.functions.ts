import { createServerFn } from "@tanstack/react-start";
import { EXTRA_LEAD_KEYS } from "@/lib/new-site";

/**
 * Server-side Formcarry post + independent owner notify (FormSubmit to bob@reimago.ai).
 * Called when the visitor presses "Choose this look". The Email Bot webhook stays a separate call.
 */
const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const list = (value: unknown, count: number, max: number) => (Array.isArray(value) ? value.map((v) => str(v, max)).filter(Boolean).slice(0, count) : []);
const clampDetails = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of EXTRA_LEAD_KEYS) {
    const v = str(raw[key], 2000);
    if (v) out[key] = v;
  }
  return out;
};

function changeRequestsText(rounds: string[]): string {
  return rounds.map((text, i) => `${i + 1}. ${text}`).join("\n");
}

export const submitLeadDelivery = createServerFn({ method: "POST" })
  .validator((input: Record<string, unknown>) => {
    const id = str(input?.id, 40);
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found.");
    const email = str(input?.email, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter an email.");
    return {
      id,
      leadId: /^[a-f0-9]{24}$/.test(str(input?.leadId, 40)) ? str(input?.leadId, 40) : "",
      email,
      website: str(input?.website, 300),
      note: str(input?.note, 800),
      gotcha: str(input?.gotcha, 200),
      previewUrl: str(input?.previewUrl, 500),
      previewPages: list(input?.previewPages, 12, 500),
      chosenLook: str(input?.chosenLook, 120),
      changeRequests: list(input?.changeRequests, 5, 400),
      pictureUrl: str(input?.pictureUrl, 500),
      pictureError: str(input?.pictureError, 400),
      designMockupUrl: str(input?.designMockupUrl, 500),
      mode: input?.mode === "new_site" ? ("new_site" as const) : ("reimagine" as const),
      businessName: str(input?.businessName, 120),
      domainChoice: str(input?.domainChoice, 20),
      domain: str(input?.domain, 200),
      chosenDomain: /^[a-z0-9-]+\.[a-z]{2,24}$/.test(str(input?.chosenDomain, 80).toLowerCase()) ? str(input?.chosenDomain, 80).toLowerCase() : "",
      domainStatus: ["selected_not_registered", "not_selected"].includes(str(input?.domainStatus, 30)) ? str(input?.domainStatus, 30) : "",
      what: str(input?.what, 600),
      location: str(input?.location, 120),
      style: str(input?.style, 400),
      logoUrl: str(input?.logoUrl, 500),
      logoSource: ["upload", "ai"].includes(str(input?.logoSource, 10)) ? str(input?.logoSource, 10) : "",
      details: clampDetails(input?.details),
    };
  })
  .handler(async ({ data }): Promise<{ ok: boolean; status: number; message: string; formcarry: string; notify: string }> => {
    // Round 18: a keyless reseller sends this step to the master, which posts Formcarry + the owner copy with its keys.
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("submitLeadDelivery", data);
    if (relayed) return relayed.value as never;
    (await import("./env.server")).logKeyPresenceOnce();
    const { deliveryStatus, postFormcarry, postOwnerNotify } = await import("./formcarry.server");
    const { publicLookUrl, publicAbsoluteBase } = await import("./publish.server");
    const { rewriteCustomerLookUrl, rewritePreviewPages } = await import("./public-base");
    const publicHost = publicAbsoluteBase();
    const previewUrl = rewriteCustomerLookUrl(data.previewUrl, data.id, publicHost);
    const previewPages = rewritePreviewPages(data.previewPages.join("\n"), data.id, publicHost);
    const pictureUrl = data.pictureUrl ? rewriteCustomerLookUrl(data.pictureUrl, data.id, publicHost) : publicLookUrl(data.id, "/img/capture");
    const fields: Record<string, string> = {
      email: data.email,
      website: data.website,
      note: data.note,
      _gotcha: data.gotcha,
      mode: data.mode,
      preview_url: previewUrl,
      preview_pages: previewPages,
      chosen_look: data.chosenLook,
      change_requests: changeRequestsText(data.changeRequests),
      picture_url: pictureUrl,
      picture_error: data.pictureError,
      ...(data.designMockupUrl ? { design_mockup_url: data.designMockupUrl } : {}),
    };
    // Round 18: a lead from a reseller site says which site it came from (Bob handles all leads for now).
    const site = (await import("./reseller/context.server")).currentSite();
    if (site) {
      fields.site_name = site.name;
      fields.site_url = site.publicBase;
      fields._subject = `${site.name} lead (reseller): ${data.website || data.businessName || "new submission"}`;
    }
    if (data.mode === "new_site") {
      fields.business_name = data.businessName;
      fields.domain_choice = data.domainChoice === "have" ? "have_domain" : data.domainChoice === "get" ? "get_domain_email_hosting" : data.domainChoice;
      if (data.domain) fields.domain = data.domain;
      if (data.chosenDomain) fields.chosen_domain = data.chosenDomain;
      if (data.domainStatus) fields.domain_status = data.domainStatus;
      if (data.what) fields.what_and_who = data.what;
      if (data.location) fields.location = data.location;
      if (data.style) fields.style = data.style;
      if (data.logoUrl) fields.logo_url = data.logoUrl;
      if (data.logoSource) fields.logo_source = data.logoSource;
      Object.assign(fields, data.details);
      if (!fields.website) fields.website = data.businessName || "new-site";
    }

    // r48: an install with its own mail set up (not the Reimago design) emails the visitor itself and uses neither
    // Reimago's Formcarry form nor FormSubmit. See lead-mail.server.ts.
    const ownMail = await import("./lead-mail.server");
    if (await ownMail.ownLeadMail()) {
      // r60: the chosen site goes live on its own free address first (house sites only for now), and the email
      // links that address. If it cannot be put live, the email links the preview as before.
      const hosted = site ? undefined : await (await import("./hosting/hosted.server")).hostChosenLook(data.id, data.mode === "new_site" ? data.businessName : data.website);
      if (hosted) fields.live_url = hosted.url;
      // r73: an email that already has a login sees this new site in its control panel straight away.
      if (hosted && data.leadId) void import("./shop/shop.server").then((shop) => shop.syncBuiltSites(data.email)).catch(() => undefined);
      const sent = await ownMail.sendOwnLeadMail({ to: data.email, lookId: data.id, fields, mode: data.mode, lookName: data.chosenLook, previewUrl: hosted?.url ?? previewUrl, pictureUrl, changeRequests: data.changeRequests });
      if (data.leadId) {
        try {
          const leads = await import("./leads.server");
          await leads.recordDelivery(data.leadId, data.id, "formcarry", "not used (own mail)");
          await leads.recordDelivery(data.leadId, data.id, "webhook", sent.customer);
          await leads.recordDelivery(data.leadId, data.id, "notify", sent.owner);
        } catch {
          /* the outcome is already logged */
        }
      }
      return { ok: sent.ok, status: sent.ok ? 200 : 502, message: sent.ok ? "Sent. Check your inbox." : "We could not send your email just now. Your look is saved; try again in a minute.", formcarry: "not used (own mail)", notify: sent.owner };
    }

    const [formcarry, notify] = await Promise.all([postFormcarry(fields), postOwnerNotify(fields)]);
    const formcarryStatus = deliveryStatus(formcarry);
    const notifyStatus = deliveryStatus(notify);
    if (data.leadId) {
      try {
        const leads = await import("./leads.server");
        await leads.recordDelivery(data.leadId, data.id, "formcarry", formcarryStatus);
        await leads.recordDelivery(data.leadId, data.id, "notify", notifyStatus);
      } catch {
        /* the delivery result is already logged */
      }
    }
    const ok = formcarry.ok || notify.ok;
    const status = formcarry.ok ? formcarry.status : notify.ok ? notify.status : formcarry.status || notify.status;
    const message = ok
      ? formcarry.ok
        ? formcarry.message
        : notify.needsActivation
          ? "The lead was saved. The owner inbox needs a one-time FormSubmit activation."
          : notify.message
      : formcarry.message || notify.message || "The form could not be sent. Try again.";
    if (!ok) console.warn(`[formcarry] look ${data.id} not delivered (formcarry=${formcarryStatus} notify=${notifyStatus})`);
    else if (!formcarry.ok) console.warn(`[formcarry] look ${data.id} stored only via owner-notify (${formcarryStatus})`);
    return { ok, status, message, formcarry: formcarryStatus, notify: notifyStatus };
  });
