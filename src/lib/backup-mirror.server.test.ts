import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db";
import { BACKUP_TABLES } from "./backup-catalog.ts";
import { ensureBackupSchema } from "./backup.server.ts";
import { MIRROR_BATCH_ROWS, START_CURSOR, mirrorCounts, mirrorStep, mirrorUrl, parseCursor, type MirrorCursor } from "./backup-mirror.server.ts";

function sqlFromPglite(pg: PGlite): Sql {
  const run = async <T>(text: string, params: unknown[] = []) => (await pg.query(text, params)).rows as T[];
  const sql = (async <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> => {
    let text = strings[0] ?? "";
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return run<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => run<T>(text, params);
  return sql;
}

const IMAGE = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 256));

async function seed(sql: Sql, leads: number): Promise<void> {
  await ensureBackupSchema(sql);
  await sql.query(
    `insert into admin_settings (id, owner_email, password_hash, admin_path, session_secret) values ('default', 'bob@example.com', 'HASH-KEPT', 'cp-test', 'SESSION-KEPT')`,
  );
  for (let i = 0; i < leads; i += 1) {
    await sql.query(
      `insert into leads (id, mode, name, email, change_requests, looks, picks, extras, attribution, notes)
       values ($1, 'new_site', $2, $3, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, $4::jsonb, '[]'::jsonb)`,
      [`lead${String(i).padStart(4, "0")}`, `Person ${i}`, `p${i}@example.com`, JSON.stringify({ site: "house", n: i })],
    );
  }
  await sql.query(`insert into preview_sites (id, host, data) values ('site1', 'example.com', '{"name":"Cafe"}'::jsonb)`);
  for (const name of ["a.jpg", "b.jpg", "c.jpg"]) {
    await sql.query(`insert into preview_images (site_id, name, type, data) values ('site1', $1, 'image/jpeg', $2)`, [name, IMAGE]);
  }
  await sql.query(
    `insert into reseller_sites (id, slug, name, key_hash, key_hint, look) values ('rs1', 'reimago-rs1', 'Reimago', 'KEYHASH-KEPT', 'abcd', 'reimago')`,
  );
}

async function runToEnd(source: Sql, mirror: Sql, budgetMs: number): Promise<{ steps: number; copied: number }> {
  let cursor: MirrorCursor = START_CURSOR;
  let steps = 0;
  let copied = 0;
  for (;;) {
    const step = await mirrorStep(source, mirror, cursor, { budgetMs });
    steps += 1;
    copied += step.copied;
    cursor = step.cursor;
    if (step.done) return { steps, copied };
    assert.ok(steps < 500, "the copy must finish");
  }
}

test("mirror: copies every table in resumable steps, with secrets, json and image bytes intact", async () => {
  const [a, b] = [new PGlite(), new PGlite()];
  const source = sqlFromPglite(a);
  const mirror = sqlFromPglite(b);
  const leads = MIRROR_BATCH_ROWS + 37;
  await seed(source, leads);

  // budgetMs 0 stops after every batch, so this also proves a run can be cut off and picked up from its cursor.
  const first = await runToEnd(source, mirror, 0);
  assert.ok(first.steps > 3, `expected several steps, got ${first.steps}`);
  assert.equal(first.copied, 1 + leads + 1 + 3 + 1);

  const counts = await mirrorCounts(source, mirror);
  assert.equal(counts.length, BACKUP_TABLES.length);
  assert.ok(counts.every((c) => c.match && c.source === c.mirror), JSON.stringify(counts.filter((c) => !c.match)));

  const settings = await mirror.query<{ password_hash: string; session_secret: string }>("select password_hash, session_secret from admin_settings");
  assert.deepEqual(settings[0], { password_hash: "HASH-KEPT", session_secret: "SESSION-KEPT" });
  const site = await mirror.query<{ key_hash: string; look: string }>("select key_hash, look from reseller_sites where id = 'rs1'");
  assert.deepEqual(site[0], { key_hash: "KEYHASH-KEPT", look: "reimago" });
  const lead = await mirror.query<{ attribution: { site: string; n: number }; name: string }>("select attribution, name from leads where id = 'lead0205'");
  assert.deepEqual(lead[0]?.attribution, { site: "house", n: 205 });
  const images = await mirror.query<{ name: string; data: Uint8Array }>("select name, data from preview_images order by name");
  assert.equal(images.length, 3);
  for (const img of images) assert.ok(Buffer.from(img.data).equals(IMAGE), `image ${img.name} must be byte-identical`);

  await a.close();
  await b.close();
});

test("mirror: running again refreshes changed rows, adds new ones, and never deletes", async () => {
  const [a, b] = [new PGlite(), new PGlite()];
  const source = sqlFromPglite(a);
  const mirror = sqlFromPglite(b);
  await seed(source, 5);
  await runToEnd(source, mirror, 60_000);

  await source.query("update leads set name = 'Renamed' where id = 'lead0002'");
  await source.query("delete from leads where id = 'lead0004'");
  await source.query(
    `insert into leads (id, mode, name, email, change_requests, looks, picks, extras, attribution, notes)
     values ('lead9999', 'reimagine', 'Late', 'late@example.com', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb)`,
  );
  await runToEnd(source, mirror, 60_000);

  const rows = await mirror.query<{ id: string; name: string }>("select id, name from leads order by id");
  assert.equal(rows.length, 6, "five originals (the deleted one is kept) plus the new one");
  assert.equal(rows.find((r) => r.id === "lead0002")?.name, "Renamed");
  assert.ok(rows.some((r) => r.id === "lead0004"), "a row deleted from production stays in the mirror");
  assert.ok(rows.some((r) => r.id === "lead9999"));
  const counts = await mirrorCounts(source, mirror);
  assert.ok(counts.every((c) => c.match), "the mirror holding more rows than the source still counts as complete");

  await a.close();
  await b.close();
});

test("mirror: a column the catalog does not know about is still copied", async () => {
  const [a, b] = [new PGlite(), new PGlite()];
  const source = sqlFromPglite(a);
  const mirror = sqlFromPglite(b);
  await seed(source, 1);
  await source.query("alter table leads add column future_field text not null default ''");
  await source.query("update leads set future_field = 'kept'");
  await runToEnd(source, mirror, 60_000);
  const rows = await mirror.query<{ future_field: string }>("select future_field from leads");
  assert.equal(rows[0]?.future_field, "kept");
  await a.close();
  await b.close();
});

test("mirror: the setting must be a Postgres address and must not be the live database", () => {
  assert.equal(mirrorUrl({}), undefined);
  assert.equal(mirrorUrl({ BACKUP_DATABASE_URL: "mysql://x/y" }), undefined);
  assert.equal(mirrorUrl({ BACKUP_DATABASE_URL: "postgres://u:p@h/db", DATABASE_URL: "postgres://u:p@h/db" }), undefined);
  assert.equal(mirrorUrl({ BACKUP_DATABASE_URL: " postgresql://u:p@backup/db ", DATABASE_URL: "postgres://u:p@live/db" }), "postgresql://u:p@backup/db");
});

test("mirror: a malformed cursor restarts from the beginning instead of failing", () => {
  assert.deepEqual(parseCursor(null), START_CURSOR);
  assert.deepEqual(parseCursor({ table: -1 }), START_CURSOR);
  assert.deepEqual(parseCursor({ table: 9999 }), START_CURSOR);
  assert.deepEqual(parseCursor({ table: 2, after: [{ nested: true }] }), { table: 2, after: null });
  assert.deepEqual(parseCursor({ table: 2, after: ["lead0007"] }), { table: 2, after: ["lead0007"] });
});
