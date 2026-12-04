/**
 * Round 48 — sends the "you chose a look" email from this install itself (wording in lead-mail.ts).
 *
 * On when: Resend is set up on this install, the visitor is NOT on the Reimago design, and nobody has pointed
 * FORMCARRY_ENDPOINT somewhere on purpose. Then the old path (Reimago's Formcarry form, FormSubmit, and a bot
 * answering from an inbox) is not used at all. The Reimago design keeps the old path exactly as it was.
 *
 * The customer's email goes out from RESEND_FROM with the brand's name on it, and replies go to that same
 * address. The owner gets a short note only if an address is set for it (a reseller site's lead email, or
 * LEAD_NOTIFY_EMAIL for the install itself); every lead is in the control panel either way.
 * Log lines are `[lead-mail] …`: outcomes only, never an address or the text.
 */
import { env } from "./env.server.ts";
import { buildLeadMail, buildOwnerNote, greetingPrompt, plainGreeting, usableGreeting, type LeadMailInput } from "./lead-mail.ts";

export async function ownLeadMail(): Promise<boolean> {
  if (!env("RESEND_API_KEY") || env("FORMCARRY_ENDPOINT")) return false;
  const { siteBrand } = await import("./site-brand.server.ts");
  const { isReimagoLook } = await import("./site-brand.ts");
  return !isReimagoLook(await siteBrand());
}

async function greeting(input: LeadMailInput): Promise<{ text: string; by: "ai" | "plain" }> {
  const fallback = plainGreeting(input);
  try {
    const ai = await import("./ai-provider.server.ts");
    if (!ai.claudeAvailable()) return { text: fallback, by: "plain" };
    const prompt = greetingPrompt(input);
    const raw = await ai.chatText({
      provider: "claude",
      model: ai.claudePagesModel(),
      messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }],
      maxTokens: 300,
      temperature: 0.7,
      timeoutMs: 12_000,
      retry: false,
    });
    const text = usableGreeting(raw, fallback);
    return { text, by: text === fallback ? "plain" : "ai" };
  } catch {
    return { text: fallback, by: "plain" };
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendOwnLeadMail(args: { to: string; fields: Record<string, string>; mode: "reimagine" | "new_site"; lookName: string; previewUrl: string; pictureUrl: string; changeRequests: string[] }): Promise<{ customer: string; owner: string; ok: boolean }> {
  const { siteBrand } = await import("./site-brand.server.ts");
  const brand = await siteBrand();
  const { resendProvider, resendFrom } = await import("./portal/mail.ts");
  const replyTo = /<([^>]+)>/.exec(resendFrom())?.[1] ?? resendFrom().trim();
  const input: LeadMailInput = {
    brandName: brand.name,
    tagline: brand.tagline,
    mode: args.mode,
    subject: (args.fields.business_name || args.fields.website || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "").slice(0, 80),
    lookName: args.lookName,
    previewUrl: args.previewUrl,
    pictureUrl: args.pictureUrl,
    changeRequests: args.changeRequests,
  };
  const hello = await greeting(input);
  const mail = buildLeadMail(input, hello.text);
  const sent = await resendProvider.send({ to: args.to, subject: mail.subject, text: mail.text, html: mail.html, fromName: brand.name, replyTo });
  const customer = sent.ok ? `sent (own mail, ${hello.by} greeting)` : "failed (own mail)";
  console.info(`[lead-mail] customer email: ${sent.ok ? "sent" : "FAILED"} · greeting by ${hello.by} · picture ${input.pictureUrl ? "yes" : "no"}`);

  let owner = "not set";
  let ownerTo = "";
  const site = (await import("./reseller/context.server.ts")).currentSite();
  if (site) {
    const record = await (await import("./reseller/sites.server.ts")).getSite(site.siteId).catch(() => undefined);
    ownerTo = record?.lead_email || record?.contact_email || "";
  } else {
    ownerTo = env("LEAD_NOTIFY_EMAIL")?.trim() ?? "";
  }
  if (EMAIL.test(ownerTo)) {
    const note = buildOwnerNote(args.fields, brand.name);
    const res = await resendProvider.send({ to: ownerTo, subject: note.subject, text: note.text, fromName: brand.name, replyTo: EMAIL.test(args.to) ? args.to : replyTo });
    owner = res.ok ? "sent (own mail)" : "failed (own mail)";
    console.info(`[lead-mail] owner note: ${res.ok ? "sent" : "FAILED"}`);
  }
  return { customer, owner, ok: sent.ok };
}
