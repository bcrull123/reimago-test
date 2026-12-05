/**
 * Round 48 — the email a visitor gets when they press "Choose this look", sent by this install itself.
 *
 * Bob (4 Dec): no form service and no bot reading an inbox. The engine writes the email and sends it straight
 * away from the install's own address; a reply comes back to the engine. This file is the wording only (no
 * network): the fixed parts are built here so a link can never be invented or altered by the AI, and the AI is
 * only ever asked for the short greeting at the top.
 */
export type LeadMailInput = {
  brandName: string;
  tagline?: string;
  mode: "reimagine" | "new_site";
  /** The visitor's site or business name, whichever we have. */
  subject: string;
  lookName: string;
  previewUrl: string;
  pictureUrl?: string;
  /** r51: the picture travels inside the message under this id (mail programs block pictures loaded from a link). */
  pictureCid?: string;
  changeRequests?: string[];
  /** r70: where to order a domain and hosting for this site, when the install sells them. */
  orderUrl?: string;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const httpsOnly = (url: string | undefined) => (url && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : "");

/** The greeting used when the AI is unavailable or its answer is not usable. */
export function plainGreeting(input: Pick<LeadMailInput, "mode" | "subject" | "lookName">): string {
  const what = input.subject ? (input.mode === "new_site" ? `the new site for ${input.subject}` : `the new look for ${input.subject}`) : "your new site";
  const look = input.lookName ? ` You picked "${input.lookName}", and it is a good one.` : "";
  return `Thanks for trying us. Here is ${what}.${look}`;
}

/**
 * Keep an AI-written greeting only if it is plain, short text. Anything with a link, an address, markup, a
 * price or a promise about money falls back to the plain greeting: the fixed part below carries every link.
 */
export function usableGreeting(raw: string, fallback: string): string {
  const text = String(raw ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < 40 || text.length > 900) return fallback;
  if (/https?:\/\/|www\.|@|<[a-z/!]|[*_#`]{2,}|\[[^\]]*\]\(/i.test(text)) return fallback;
  if (/[$€£]\s?\d|\d+\s?(usd|dollars)|\bguarantee|\bper (month|year)\b|\/mo\b|\bearn\b|\bincome\b|\brevenue\b|\bprofit/i.test(text)) return fallback;
  return text;
}

/** What the AI is asked for: two to four friendly sentences, nothing else. */
export function greetingPrompt(input: Pick<LeadMailInput, "brandName" | "tagline" | "mode" | "subject" | "lookName" | "changeRequests">): { system: string; user: string } {
  return {
    system: [
      `You write the opening of a short email from ${input.brandName}${input.tagline ? ` (${input.tagline})` : ""}, a company that redesigns and builds websites.`,
      "Voice: one plain-spoken, friendly person. No jargon, no hype, no exclamation marks, no emoji.",
      "Write two to four sentences of plain text. No greeting line with a name, no sign-off, no subject line.",
      "Never include a link, an email address, a price, a discount, a deadline, or any promise about sales, money or results.",
      "Do not invent facts about the business. Only use what you are given.",
      "The rest of the email (the link to their site, the picture, how to reply) is added after your text, so do not mention attachments or tell them where to click.",
    ].join("\n"),
    user: [
      input.mode === "new_site" ? "They asked us to build a brand-new website." : "They asked us to redesign their existing website.",
      input.subject ? `Their site or business: ${input.subject}` : "",
      input.lookName ? `The design they just chose is called: ${input.lookName}` : "",
      input.changeRequests?.length ? `Changes they asked for along the way: ${input.changeRequests.slice(0, 3).join("; ").slice(0, 400)}` : "",
      "Thank them, say something specific and true about choosing that design, and tell them their preview is ready.",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function leadMailSubject(input: Pick<LeadMailInput, "brandName" | "subject">): string {
  const about = input.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 60);
  return about ? `Your new look for ${about} is ready` : `Your new site from ${input.brandName} is ready`;
}

/** The whole email: the greeting, then the fixed part with the links, as text and as simple HTML. */
export function buildLeadMail(input: LeadMailInput, greeting: string): { subject: string; text: string; html: string } {
  const preview = httpsOnly(input.previewUrl);
  const picture = httpsOnly(input.pictureUrl);
  const sign = [input.brandName, input.tagline ?? ""].filter(Boolean);
  const next = "Want something changed, or ready to make it live? Just reply to this email and tell us. A person reads every reply.";
  const shown = preview.replace(/^https:\/\//, "");
  const order = httpsOnly(input.orderUrl);
  const text = [
    preview ? `See your new site at:\n${preview}` : "",
    "",
    greeting,
    "",
    picture ? `\nA picture of the homepage:\n${picture}` : "",
    "",
    next,
    "",
    order ? `Want it on your own name, like yourbusiness.com? Pick a domain here:\n${order}` : "",
    "",
    sign.join("\n"),
  ]
    .filter((line, i, all) => !(line === "" && all[i - 1] === ""))
    .join("\n")
    .trim();
  const paras = greeting.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#111111;max-width:560px">`,
    // r51 (Bob: "it didn't show the site or an obvious link"): the address in plain sight first, then the words,
    // then the picture of the homepage inside the message itself.
    preview ? `<p style="margin:0 0 16px;font-size:17px">See your new site at:<br><a href="${esc(preview)}" style="color:#0b57d0;font-weight:bold">${esc(shown)}</a></p>` : "",
    paras,
    preview ? `<p style="margin:22px 0"><a href="${esc(preview)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">See your new site</a></p>` : "",
    preview && (input.pictureCid || picture) ? `<p style="margin:0 0 18px"><a href="${esc(preview)}"><img src="${input.pictureCid ? `cid:${esc(input.pictureCid)}` : esc(picture)}" alt="Your new homepage" width="560" style="display:block;max-width:100%;height:auto;border:1px solid #dddddd;border-radius:8px"></a></p>` : "",
    `<p style="margin:0 0 14px">${esc(next)}</p>`,
    order ? `<p style="margin:0 0 14px">Want it on your own name, like yourbusiness.com? <a href="${esc(order)}" style="color:#0b57d0;font-weight:bold">Pick a domain here</a>.</p>` : "",
    `<p style="margin:18px 0 0"><strong>${esc(input.brandName)}</strong>${input.tagline ? `<br><span style="color:#555555">${esc(input.tagline)}</span>` : ""}</p>`,
    `</div>`,
  ].join("");
  return { subject: leadMailSubject(input), text, html };
}

/** The short note the site's owner gets about a new lead (only when an address for it is set). */
export function buildOwnerNote(fields: Record<string, string>, brandName: string): { subject: string; text: string } {
  const order = ["email", "website", "business_name", "mode", "chosen_look", "note", "change_requests", "live_url", "preview_url", "picture_url", "chosen_domain", "domain", "site_name"];
  const keys = [...order.filter((k) => fields[k]), ...Object.keys(fields).filter((k) => !order.includes(k) && !k.startsWith("_") && fields[k])];
  const lines = keys.map((k) => `${k.replace(/_/g, " ")}: ${String(fields[k]).slice(0, 1200)}`);
  const about = (fields.website || fields.business_name || "a new site").replace(/[\r\n]+/g, " ").slice(0, 60);
  return { subject: `${brandName}: someone chose a look for ${about}`, text: [`A visitor pressed "Choose this look". They have been emailed their preview.`, "", ...lines].join("\n") };
}
