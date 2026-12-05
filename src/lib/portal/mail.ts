/**
 * Email delivery for portal login codes. A small provider interface; Resend is
 * the first implementation. The portal starts and the admin bootstrap path
 * work when RESEND_API_KEY is missing — sending just returns a clear "not configured".
 */
import { env } from "@/lib/env.server";

export type MailMessage = { to: string; subject: string; text: string; html?: string; /** Sent on behalf of a reseller: its name replaces ours as the sender's display name. */ fromName?: string; /** Where a reply should go (r48). */ replyTo?: string; /** Pictures shown inside the message (r51): the HTML refers to one as cid:<contentId>. */ inline?: { filename: string; contentBase64: string; contentId: string }[] };
export type MailResult = { ok: true; id?: string } | { ok: false; error: string; configured: boolean };

export type MailProvider = { name: string; configured: boolean; send(msg: MailMessage): Promise<MailResult> };

export function resendFrom(): string {
  return env("RESEND_FROM") || "Reimago <noreply@reimago.ai>";
}

/** The sender line, with a reseller's name in place of ours when the message goes out on its behalf. */
export function fromLine(fromName?: string): string {
  const base = resendFrom();
  const name = (fromName ?? "").replace(/[<>"\r\n]/g, "").trim().slice(0, 60);
  if (!name) return base;
  const address = /<([^>]+)>/.exec(base)?.[1] ?? base.trim();
  return `${name} <${address}>`;
}

export function resendConfigured(): boolean {
  return Boolean(env("RESEND_API_KEY"));
}

export function loginCodeEmail(code: string, siteName: string): MailMessage["text"] {
  return `Your sign-in code for ${siteName} is ${code}. It expires in 10 minutes and can be used once. If you did not request this, you can ignore this message.`;
}

export const resendProvider: MailProvider = {
  name: "resend",
  get configured() {
    return resendConfigured();
  },
  async send(msg) {
    const key = env("RESEND_API_KEY");
    if (!key) return { ok: false, configured: false, error: "Email sending is not configured (RESEND_API_KEY)." };
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: fromLine(msg.fromName), to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, ...(msg.replyTo ? { reply_to: msg.replyTo } : {}), ...(msg.inline?.length ? { attachments: msg.inline.map((a) => ({ filename: a.filename, content: a.contentBase64, content_id: a.contentId })) } : {}) }),
      });
      if (!res.ok) return { ok: false, configured: true, error: "The sign-in email could not be sent. Try again shortly." };
      const body = (await res.json().catch(() => ({}))) as { id?: string };
      return { ok: true, id: body.id };
    } catch {
      return { ok: false, configured: true, error: "The sign-in email could not be sent. Try again shortly." };
    }
  },
};

export function mailProvider(): MailProvider {
  return resendProvider;
}
