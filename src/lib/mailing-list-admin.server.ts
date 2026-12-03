/**
 * Admin mailing list API under the secret admin path. Never linked publicly.
 * This round never sends marketing email.
 */
import { consentOnly, issueUnsubscribeToken, listMailingList, mailingListToCsv, mailingStoreProblem, markUnsubscribed } from "./mailing-list.server.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

export async function handleMailingAdmin(request: Request, route: string, method: string): Promise<Response> {
  const store = mailingStoreProblem();
  if (store && method !== "GET") return json({ error: store }, 503);

  if (route === "mailing" && method === "GET") {
    if (store) return json({ rows: [], store_problem: store });
    const url = new URL(request.url);
    const filters = { q: url.searchParams.get("q") ?? "", consent: url.searchParams.get("consent") ?? "", verified: url.searchParams.get("verified") ?? "" };
    const rows = await listMailingList(filters);
    return json({ rows, store_problem: store });
  }

  if (route === "mailing.csv" && method === "GET") {
    if (store) return json({ error: store }, 503);
    const url = new URL(request.url);
    const filters = { q: url.searchParams.get("q") ?? "", consent: url.searchParams.get("consent") ?? "", verified: url.searchParams.get("verified") ?? "" };
    let rows = await listMailingList(filters);
    if (filters.consent === "yes") rows = consentOnly(rows);
    const csv = mailingListToCsv(rows);
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="mailing-list.csv"',
        "cache-control": "private, no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  }

  if ((route === "mailing/unsubscribe" || route === "mailing/unsub") && method === "POST") {
    if (store) return json({ error: store }, 503);
    const body = (await request.json().catch(() => ({}))) as { email?: unknown };
    const email = typeof body.email === "string" ? body.email : "";
    const result = await markUnsubscribed(email, "admin");
    if (!result.ok) return json({ error: result.error }, 400);
    return json({ ok: true });
  }

  if (route === "mailing/unsubscribe-link" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { email?: unknown };
    const email = typeof body.email === "string" ? body.email : "";
    const token = issueUnsubscribeToken(email);
    if (typeof token !== "string") return json({ error: token.error }, 503);
    const origin = new URL(request.url).origin;
    return json({ ok: true, path: `/unsubscribe?t=${token}` /* origin used only to build a path-relative link */, origin });
  }

  return json({ error: "Not found." }, 404);
}
