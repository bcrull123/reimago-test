/**
 * SMS delivery for portal login codes. Twilio adapter stays disabled until
 * TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM are all set.
 * Never logs token or message body.
 */
import { env } from "@/lib/env.server";

export type SmsResult = { ok: true } | { ok: false; error: string; configured: boolean };
export type SmsProvider = { name: string; configured: boolean; send(to: string, body: string): Promise<SmsResult> };

export function twilioConfigured(): boolean {
  return Boolean(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_FROM"));
}

export const twilioProvider: SmsProvider = {
  name: "twilio",
  get configured() {
    return twilioConfigured();
  },
  async send(to, body) {
    const sid = env("TWILIO_ACCOUNT_SID");
    const token = env("TWILIO_AUTH_TOKEN");
    const from = env("TWILIO_FROM");
    if (!sid || !token || !from) return { ok: false, configured: false, error: "Text messages are not configured yet." };
    try {
      const auth = Buffer.from(`${sid}:${token}`).toString("base64");
      const params = new URLSearchParams({ To: to, From: from, Body: body });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: "POST",
        headers: { authorization: `Basic ${auth}`, "content-type": "application/x-www-form-urlencoded" },
        body: params,
      });
      if (!res.ok) return { ok: false, configured: true, error: "The sign-in text could not be sent. Try email, or try again shortly." };
      return { ok: true };
    } catch {
      return { ok: false, configured: true, error: "The sign-in text could not be sent. Try email, or try again shortly." };
    }
  },
};

export function smsProvider(): SmsProvider {
  return twilioProvider;
}

export function loginCodeSms(code: string, siteName: string): string {
  return `${siteName} sign-in code: ${code}. Expires in 10 minutes.`;
}
