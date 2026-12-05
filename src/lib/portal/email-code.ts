/**
 * Round 75 — six-digit codes sent by email (the pure half).
 *
 * Bob (5 Dec 2026): "Leave them on the site and have them enter a code like most other sites. Have a popup that
 * says enter code. Make it 6 characters of numbers." Two uses: proving an email address is theirs, and getting
 * back in when a password is forgotten.
 */
export type CodePurpose = "verify" | "reset";
export const CODE_MINUTES = 15;
export const CODE_MAX_TRIES = 5;

/** Whatever was typed or pasted ("123 456", "123-456") as six digits, or "" when it is not six digits. */
export function cleanCode(typed: unknown): string {
  const digits = String(typed ?? "").replace(/\D+/g, "");
  return digits.length === 6 ? digits : "";
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function codeMail(input: { brandName: string; code: string; purpose: CodePurpose }): { subject: string; text: string; html: string } {
  const spaced = `${input.code.slice(0, 3)} ${input.code.slice(3)}`;
  const why = input.purpose === "reset" ? "to choose a new password" : "to confirm this is your email address";
  const text = [`Your ${input.brandName} code is ${spaced}`, "", `Type it into the box on ${input.brandName} ${why}. It works for ${CODE_MINUTES} minutes.`, "", "If you did not ask for this, ignore this email. Nothing changes without the code.", "", input.brandName].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#141414;max-width:480px">
<p>Your ${esc(input.brandName)} code is</p>
<p style="font-size:34px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">${esc(spaced)}</p>
<p>Type it into the box on ${esc(input.brandName)} ${why}. It works for ${CODE_MINUTES} minutes.</p>
<p style="color:#555555;font-size:14px">If you did not ask for this, ignore this email. Nothing changes without the code.</p>
<p>${esc(input.brandName)}</p>
</div>`;
  return { subject: `${spaced} is your ${input.brandName} code`, text, html };
}
