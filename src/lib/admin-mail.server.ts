/**
 * Round 59 — the control panel's Mail screen: read what arrived at the install's address and answer it.
 * Received mail is listed and read from Resend's Receiving API with the key the engine already has; sent mail
 * from its Emails API. Which received messages have been opened is kept in our own small table.
 */
import { env } from "@/lib/env.server";
import { addressOf, htmlToText } from "./admin-mail.ts";

const API = "https://api.resend.com";

export type MailRow = { id: string; from: string; to: string[]; subject: string; at: string; attachments: number; seen: boolean; status?: string };
export type MailFull = MailRow & { text: string; reply_to: string; message_id: string; files: { name: string; size: number }[] };

async function call(path: string, init?: { method?: string; body?: unknown }): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const key = env("RESEND_API_KEY");
  if (!key) return { ok: false, status: 0, data: { message: "Email is not set up on this server (RESEND_API_KEY)." } };
  try {
    const res = await fetch(`${API}${path}`, {
      method: init?.method ?? "GET",
      headers: { authorization: `Bearer ${key}`, ...(init?.body ? { "content-type": "application/json" } : {}) },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { message: "The mail service did not answer." } };
  }
}

let ready: Promise<void> | null = null;
async function seenTable() {
  const { getSql } = await import("./db.ts");
  const sql = await getSql();
  ready ??= (async () => {
    await sql.query("create table if not exists admin_mail_seen (id text primary key, seen_at timestamptz not null default now())");
  })();
  await ready;
  return sql;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : []);
const str = (v: unknown, max = 400): string => (typeof v === "string" ? v.slice(0, max) : "");

function rowOf(raw: Record<string, unknown>, seen: Set<string>, box: "inbox" | "sent"): MailRow {
  const id = str(raw.id, 80);
  return { id, from: str(raw.from), to: list(raw.to).slice(0, 10), subject: str(raw.subject) || "(no subject)", at: str(raw.created_at, 40), attachments: Array.isArray(raw.attachments) ? raw.attachments.length : 0, seen: box === "sent" || seen.has(id), status: box === "sent" ? str(raw.last_event, 30) : undefined };
}

export async function listMail(box: "inbox" | "sent"): Promise<{ ok: true; rows: MailRow[]; address: string } | { ok: false; error: string }> {
  const res = await call(box === "inbox" ? "/emails/receiving?limit=50" : "/emails?limit=50");
  if (!res.ok) return { ok: false, error: str(res.data.message, 200) || `The mail service refused the request (${res.status}).` };
  const rawRows = (Array.isArray(res.data.data) ? res.data.data : []) as Record<string, unknown>[];
  let seen = new Set<string>();
  if (box === "inbox" && rawRows.length) {
    const sql = await seenTable();
    const ids = rawRows.map((r) => str(r.id, 80));
    const got = (await sql.query("select id from admin_mail_seen where id = any($1)", [ids])) as { id: string }[];
    seen = new Set(got.map((g) => g.id));
  }
  const { resendFrom } = await import("@/lib/portal/mail");
  return { ok: true, rows: rawRows.map((r) => rowOf(r, seen, box)), address: addressOf(resendFrom()) };
}

export async function readMail(box: "inbox" | "sent", id: string): Promise<{ ok: true; mail: MailFull } | { ok: false; error: string }> {
  if (!/^[a-z0-9-]{8,80}$/i.test(id)) return { ok: false, error: "No such message." };
  const res = await call(box === "inbox" ? `/emails/receiving/${id}` : `/emails/${id}`);
  if (!res.ok) return { ok: false, error: str(res.data.message, 200) || "That message could not be read." };
  const raw = res.data;
  if (box === "inbox") {
    const sql = await seenTable();
    await sql.query("insert into admin_mail_seen (id) values ($1) on conflict (id) do nothing", [id]);
  }
  const headers = (raw.headers && typeof raw.headers === "object" ? raw.headers : {}) as Record<string, unknown>;
  const text = typeof raw.text === "string" && raw.text.trim() ? raw.text : htmlToText(typeof raw.html === "string" ? raw.html : "");
  const base = rowOf(raw, new Set([id]), box);
  return {
    ok: true,
    mail: {
      ...base,
      // The sender's name, when the service kept it ("Ann Lee <ann@example.com>").
      from: str(headers.from) || base.from,
      text: text.slice(0, 60_000),
      reply_to: list(raw.reply_to)[0] ?? "",
      message_id: str(raw.message_id, 300),
      files: (Array.isArray(raw.attachments) ? (raw.attachments as Record<string, unknown>[]) : []).map((a) => ({ name: str(a.filename, 120) || "file", size: Number(a.size ?? 0) })),
    },
  };
}

export async function sendAdminMail(input: { to: string; subject: string; text: string; inReplyTo?: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const to = addressOf(input.to);
  if (!to) return { ok: false, error: "That is not an email address." };
  const subject = String(input.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const text = String(input.text ?? "").trim().slice(0, 50_000);
  if (!subject || !text) return { ok: false, error: "Write a subject and a message first." };
  const { resendFrom } = await import("@/lib/portal/mail");
  const from = resendFrom();
  const inReplyTo = /^<[^<>\s]{3,280}>$/.test(input.inReplyTo ?? "") ? input.inReplyTo! : "";
  const res = await call("/emails", { method: "POST", body: { from, to: [to], subject, text, reply_to: addressOf(from), ...(inReplyTo ? { headers: { "In-Reply-To": inReplyTo, References: inReplyTo } } : {}) } });
  if (!res.ok) return { ok: false, error: str(res.data.message, 200) || "The message could not be sent." };
  console.info(`[mail] sent from the control panel to ${to.replace(/^(.).*(@.*)$/, "$1…$2")}${inReplyTo ? " (a reply)" : ""}`);
  return { ok: true, id: str(res.data.id, 80) };
}
