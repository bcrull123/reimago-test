/**
 * Isolated in-memory SQL for local tests (PORTAL_TEST_STORE=pglite).
 * Never used when DATABASE_URL, GROK_PROJECT_ID, or VERCEL is set.
 */
import type { Sql } from "@/lib/db";
import { env } from "@/lib/env.server";

let ready: Promise<Sql> | null = null;

export function useTestSql(): boolean {
  return env("PORTAL_TEST_STORE") === "pglite" && !env("DATABASE_URL") && !env("GROK_PROJECT_ID") && !env("VERCEL");
}

export async function appOrTestSql(): Promise<Sql> {
  if (!useTestSql()) {
    const { getSql } = await import("@/lib/db");
    return getSql();
  }
  ready ??= (async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite();
    await pg.waitReady;
    const sql = (async () => {
      throw new Error("test sql is query-only");
    }) as unknown as Sql;
    sql.query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
    return sql;
  })();
  return ready;
}
