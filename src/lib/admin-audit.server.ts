/**
 * Round 25 — short admin audit log (lead delete, dedupe). No secrets, no hosting
 * credentials, no card data. Uses the app SQL store (Neon or in-memory PGLite).
 */
import { env } from "@/lib/env.server";

export type AdminAudit = {
  id: string;
  actor: string;
  action: string;
  detail: string;
  at: string;
};

let ready: Promise<void> | null = null;
async function table() {
  const { appOrTestSql } = await import("@/lib/test-sql.server");
  const sql = await appOrTestSql();
  ready ??= (async () => {
    await sql.query(`create table if not exists admin_audit (
      id text primary key,
      actor text not null default 'admin',
      action text not null,
      detail text not null default '',
      at timestamptz not null default now()
    )`);
    await sql.query("create index if not exists admin_audit_at on admin_audit (at desc)");
  })().catch((error) => {
    ready = null;
    throw error;
  });
  await ready;
  return sql;
}

function newId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function writeAdminAudit(action: string, detail: string, actor = "admin"): Promise<void> {
  const sql = await table();
  await sql.query("insert into admin_audit (id, actor, action, detail) values ($1,$2,$3,$4)", [
    newId(),
    actor.slice(0, 80),
    action.slice(0, 80),
    detail.slice(0, 800),
  ]);
  void env;
}

export async function listAdminAudit(limit = 50): Promise<AdminAudit[]> {
  const sql = await table();
  const cap = Math.min(200, Math.max(1, limit));
  const rows = await sql.query<{ id: string; actor: string; action: string; detail: string; at: unknown }>(
    `select id, actor, action, detail, at from admin_audit order by at desc limit ${cap}`,
  );
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));
  return rows.map((r) => ({ id: r.id, actor: r.actor, action: r.action, detail: r.detail, at: iso(r.at) }));
}
