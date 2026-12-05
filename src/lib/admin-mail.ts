/**
 * Round 59 (Bob, 4 Dec 2026: "At my admin I need a simple email client. Most will be automated but for those
 * rare ones.") — the parts of the control panel's Mail screen with no I/O.
 *
 * Mail to the install's address is received and kept by the sending service (Resend, receiving switched on);
 * the screen reads it from there and sends replies through the same service. Nothing is fetched from a mailbox.
 */

/** A message's words, from its HTML when it has no plain-text part. Never rendered as HTML in the panel. */
export function htmlToText(html: string): string {
  return String(html ?? "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const words = label.replace(/<[^>]+>/g, "").trim();
      return words && words !== href ? `${words} (${href})` : href;
    })
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function replySubject(subject: string): string {
  const s = String(subject ?? "").trim();
  return /^re:/i.test(s) ? s : `Re: ${s || "(no subject)"}`;
}

/** The original message under a reply, each line marked the way mail programs do. */
export function quoted(from: string, when: string, text: string): string {
  const body = String(text ?? "").split("\n").slice(0, 200).map((line) => `> ${line}`).join("\n");
  return `\n\nOn ${when}, ${from} wrote:\n${body}`;
}

/** "Name <a@b.c>" or "a@b.c" -> "a@b.c"; empty when there is no usable address. */
export function addressOf(value: string): string {
  const raw = String(value ?? "").trim();
  const inner = /<([^<>\s]+@[^<>\s]+)>/.exec(raw)?.[1] ?? raw;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(inner) ? inner.toLowerCase() : "";
}
