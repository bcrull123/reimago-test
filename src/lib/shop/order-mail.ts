/**
 * Round 70 — the confirmation a buyer gets when their order is finished (wording only, no network).
 * Every link and number here is built by the engine; nothing is written by an AI.
 */
import { dollars, type OrderMoney } from "./pricing.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function orderMail(input: { brandName: string; firstName?: string; domain: string; money: OrderMoney; portalUrl: string; email: string; practice: boolean }): { subject: string; text: string; html: string } {
  const hello = input.firstName ? `Hi ${input.firstName},` : "Hi,";
  const site = `https://${input.domain}/`;
  const practice = input.practice ? "This was a practice order: the name is not really registered and no money was taken." : "";
  const lines = [
    hello,
    "",
    `Your order is done. ${input.domain} is registered in your name and your site is on it.`,
    practice,
    "",
    `Your site: ${site}`,
    "A brand-new name can take from a few minutes to a few hours to start working everywhere.",
    "",
    "What you paid",
    `  ${input.domain}, first year: ${dollars(input.money.domainPrice)}`,
    `  Hosting, one year: ${dollars(input.money.hostingPrice)}`,
    `  Total: ${dollars(input.money.total)}`,
    "",
    "Your control panel (to see your site and ask for changes):",
    `  ${input.portalUrl}`,
    `  Sign in with ${input.email} and the password you chose when you ordered.`,
    "",
    "Questions? Just reply to this email. A person reads it.",
    "",
    input.brandName,
  ].filter((l, i, all) => !(l === "" && all[i - 1] === ""));
  const text = lines.join("\n");
  const row = (a: string, b: string, bold = false) => `<tr><td style="padding:6px 0;${bold ? "font-weight:700;" : ""}">${esc(a)}</td><td style="padding:6px 0;text-align:right;${bold ? "font-weight:700;" : ""}">${esc(b)}</td></tr>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#141414;max-width:560px">
<p>${esc(hello)}</p>
<p>Your order is done. <strong>${esc(input.domain)}</strong> is registered in your name and your site is on it.</p>
${practice ? `<p style="background:#fff3c4;padding:10px 12px;border-radius:6px">${esc(practice)}</p>` : ""}
<p><a href="${esc(site)}" style="display:inline-block;background:#141414;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:700">See your site</a></p>
<p style="color:#555555;font-size:14px">A brand-new name can take from a few minutes to a few hours to start working everywhere.</p>
<table style="width:100%;border-collapse:collapse;border-top:1px solid #dddddd;border-bottom:1px solid #dddddd;margin:18px 0">
${row(`${input.domain}, first year`, dollars(input.money.domainPrice))}
${row("Hosting, one year", dollars(input.money.hostingPrice))}
${row("Total", dollars(input.money.total), true)}
</table>
<p><strong>Your control panel</strong> (to see your site and ask for changes):<br><a href="${esc(input.portalUrl)}">${esc(input.portalUrl)}</a><br>Sign in with ${esc(input.email)} and the password you chose when you ordered.</p>
<p>Questions? Just reply to this email. A person reads it.</p>
<p>${esc(input.brandName)}</p>
</div>`;
  return { subject: `${input.domain} is yours, and your site is on it`, text, html };
}
