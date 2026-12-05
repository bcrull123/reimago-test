/**
 * Round 12 / 12b — the admin JSON/CSV API. Mounted by src/routes/$cp.api.$.ts, so it lives under the
 * secret path (`/<path>/api/...`), which comes from ADMIN_PATH when set, otherwise from first-run /setup.
 * Everything except `login` needs the `rmg_admin` session cookie; a wrong / unset path answers a plain 404.
 */
import { createHash } from "node:crypto";
import {
  ADMIN_HEADERS, clearedCookieFor, getAdminConfig, isSignedIn, logAdminStateOnce, loginWait,
  noteLoginFailure, clearLoginFailures, passwordMatches, pathEquals, sessionCookieFor, type AdminConfig,
} from "@/lib/admin-auth.server";
import { env, isWorkspacePreview } from "@/lib/env.server";
import { leadsToCsv } from "@/lib/leads";
import { requestIsHttps, requestOrigin } from "@/lib/admin-setup.server";

const notFound = () => new Response("Not Found", { status: 404, headers: { "x-robots-tag": "noindex" } });
const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", ...ADMIN_HEADERS });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
};

function clientKey(request: Request): string {
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || request.headers.get("x-real-ip") || "anonymous";
  return createHash("sha256").update(`admin-login:${ip}`).digest("hex").slice(0, 12);
}

/** Round 13: is the Email Bot reply webhook set up? (presence only, never a value) */
async function webhookState(): Promise<{ configured: boolean; problem?: string }> {
  const { replyWebhookProblem } = await import("@/lib/reply-webhook.server");
  const problem = replyWebhookProblem();
  return problem ? { configured: false, problem } : { configured: true };
}

const adminUrl = (request: Request, path: string) => `${requestOrigin(request)}/${path}`;

function settingsPayload(cfg: AdminConfig, request: Request) {
  const envOverride = cfg.source === "env";
  return {
    source: cfg.source,
    email: cfg.email,
    adminPath: cfg.path,
    adminUrl: adminUrl(request, cfg.path),
    envOverride,
    canChangePassword: !envOverride,
    canRegeneratePath: !envOverride,
    brandName: cfg.brandName,
    brandColor: cfg.brandColor,
  };
}

export async function handleAdminApi(request: Request, cp: string, splat: string): Promise<Response> {
  await logAdminStateOnce();
  const cfg = await getAdminConfig();
  if (!cfg || !pathEquals(cp, cfg.path)) return notFound();
  const method = request.method.toUpperCase();
  const route = splat.replace(/^\/+|\/+$/g, "");
  const key = clientKey(request);
  const https = requestIsHttps(request);

  if ((method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") && request.headers.get("x-rmg-admin") !== "1") return json({ error: "Bad request." }, 400);

  if (route === "login" && method === "POST") {
    const wait = loginWait(key);
    if (wait > 0) {
      console.warn(`[admin] login blocked: too many wrong passwords from client ${key} (retry in ${wait}s)`);
      return json({ error: `Too many tries. Wait ${Math.ceil(wait / 60)} min and try again.`, retry_after: wait }, 429);
    }
    const body = (await request.json().catch(() => ({}))) as { password?: unknown };
    if (typeof body.password === "string" && (await passwordMatches(body.password, cfg))) {
      clearLoginFailures(key);
      console.info(`[admin] login ok (client ${key})`);
      return json({ ok: true }, 200, [sessionCookieFor(cfg, https)]);
    }
    noteLoginFailure(key);
    console.warn(`[admin] login FAILED (client ${key})`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return json({ error: "That password is not right." }, 401);
  }

  if (route === "logout" && method === "POST") {
    console.info("[admin] logout");
    return json({ ok: true }, 200, [clearedCookieFor(cfg.path, https)]);
  }

  if (!isSignedIn(request.headers.get("cookie"), cfg)) return json({ error: "Sign in required." }, 401);

  if (route === "settings" && method === "GET") return json(settingsPayload(cfg, request));

  if ((route === "backup" || route === "backup.json") && (method === "GET" || method === "POST")) {
    const { backupRateLimited, backupFilename, getBackupSql, backupIndexResponse, backupPartResponse, recordBackupAudit } = await import("@/lib/backup.server");
    const url = new URL(request.url);
    const part = (url.searchParams.get("part") ?? "").trim();
    try {
      const sql = await getBackupSql();
      if (!part || part === "index") {
        if (method !== "GET") return json({ error: "Use GET to start a backup download." }, 400);
        if (backupRateLimited(clientKey(request))) {
          const { writeAdminAudit } = await import("@/lib/admin-audit.server");
          await writeAdminAudit("backup.rate", "too many backup downloads").catch(() => undefined);
          return json({ error: "Too many backup downloads. Try again in a little while." }, 429);
        }
        const filename = backupFilename();
        // Write the audit row before the index is counted so this download is inside the snapshot, not after it.
        await recordBackupAudit(`start file=${filename}`);
        const { response, index, bytes } = await backupIndexResponse(sql, { filename });
        for (const [header, value] of Object.entries(ADMIN_HEADERS)) response.headers.set(header, value);
        console.info(`[admin] backup start: file=${index.filename} rows=${index.totals.rows} parts=${index.totals.parts} estimated_bytes=${index.totals.estimated_bytes} index_bytes=${bytes} as_of=${index.snapshot.at}`);
        return response;
      }
      const body = method === "POST" ? ((await request.json().catch(() => ({}))) as { plan?: unknown; as_of?: unknown }) : {};
      const plan = body.plan && typeof body.plan === "object" ? (body.plan as import("@/lib/backup").BackupPartPlan) : undefined;
      const asOf = typeof body.as_of === "string" && body.as_of ? body.as_of : (url.searchParams.get("as_of") ?? undefined);
      const { response, part: payload, filename, bytes } = await backupPartResponse(sql, part, { plan, asOf });
      for (const [header, value] of Object.entries(ADMIN_HEADERS)) response.headers.set(header, value);
      console.info(`[admin] backup part: ${payload.part} bytes=${bytes} file=${filename}`);
      return response;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
      console.error(`[admin] backup failed: ${message}`);
      if (message.startsWith("Unknown backup part:")) return json({ error: "That backup part was not found. Start the download again." }, 404);
      return json({ error: "Could not build the backup. Try again." }, 500);
    }
  }

  // Mirror production into the owner's own Postgres (BACKUP_DATABASE_URL). Full fidelity, server to server.
  if (route === "backup-mirror" && (method === "GET" || method === "POST")) {
    const { mirrorUrl, mirrorStep, mirrorCounts, parseCursor } = await import("@/lib/backup-mirror.server");
    const target = mirrorUrl();
    if (!target) return json(method === "GET" ? { configured: false } : { error: "BACKUP_DATABASE_URL is not set, or it points at this app's own database." }, method === "GET" ? 200 : 400);
    const { getBackupSql, createSqlFromUrl } = await import("@/lib/backup.server");
    let mirror: Awaited<ReturnType<typeof createSqlFromUrl>> | undefined;
    try {
      const source = await getBackupSql();
      mirror = await createSqlFromUrl(target);
      if (method === "GET") return json({ configured: true, counts: await mirrorCounts(source, mirror.sql) });
      const body = (await request.json().catch(() => ({}))) as { cursor?: unknown };
      const cursor = parseCursor(body.cursor);
      if (cursor.table === 0 && !cursor.after) {
        const { writeAdminAudit } = await import("@/lib/admin-audit.server");
        await writeAdminAudit("backup.mirror", "start").catch(() => undefined);
      }
      const step = await mirrorStep(source, mirror.sql, cursor);
      console.info(`[admin] backup mirror: copied=${step.copied} table=${step.table || "-"} done=${step.done}`);
      return json({ done: step.done, cursor: step.cursor, table: step.table, copied: step.copied });
    } catch (error) {
      // Never echo the error text: a driver message can contain the connection string.
      console.error(`[admin] backup mirror failed: ${error instanceof Error ? error.name : "error"}`);
      return json({ error: "The copy to the backup database stopped. Check BACKUP_DATABASE_URL, then run it again; it resumes." }, 500);
    } finally {
      await mirror?.end().catch(() => undefined);
    }
  }

  if (route === "settings/password" && method === "POST") {
    if (cfg.source !== "db") return json({ error: "Sign-in is using ADMIN_PASSWORD from the server environment, which takes priority. Remove it to use the in-app password." }, 400);
    const body = (await request.json().catch(() => ({}))) as { current?: unknown; next?: unknown; confirm?: unknown };
    const current = typeof body.current === "string" ? body.current : "";
    const next = typeof body.next === "string" ? body.next : "";
    const confirm = typeof body.confirm === "string" ? body.confirm : "";
    if (next !== confirm) return json({ error: "The two passwords do not match." }, 400);
    try {
      const { updateAdminPassword } = await import("@/lib/admin-settings.server");
      const result = await updateAdminPassword(current, next);
      if (!result.ok) {
        if (result.reason === "auth") return json({ error: "That current password is not right." }, 400);
        if (result.reason === "invalid") return json({ error: "Choose a password of at least 10 characters." }, 400);
        return json({ error: "Could not change the password." }, 400);
      }
      return json({ ok: true, ...settingsPayload(result.config, request) }, 200, [sessionCookieFor(result.config, https)]);
    } catch (error) {
      console.error(`[admin] password change failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
      return json({ error: "Could not change the password. Try again." }, 500);
    }
  }

  if (route === "settings/path" && method === "POST") {
    if (cfg.source !== "db") return json({ error: "The admin address is set by ADMIN_PATH in the server environment, which takes priority. Remove it to use the in-app address." }, 400);
    try {
      const { regenerateAdminPath } = await import("@/lib/admin-settings.server");
      const result = await regenerateAdminPath();
      if (!result.ok) return json({ error: "Could not create a new address." }, 400);
      console.info("[admin] owner moved to a new admin path");
      return json(
        { ok: true, ...settingsPayload(result.config, request) },
        200,
        [clearedCookieFor(result.previousPath, https), sessionCookieFor(result.config, https)],
      );
    } catch (error) {
      console.error(`[admin] path regenerate failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
      return json({ error: "Could not create a new address. Try again." }, 500);
    }
  }

  // Round 13: the Cursor hand-off is admin-only. It used to be a public server function behind a public button; with a
  // CURSOR_API_KEY set that let any visitor start agents on the owner's account. Needs this session and is rate limited.
  if (route === "cursor-handoff" && method === "POST") {
    const server = await import("@/lib/reimagine.server");
    if (server.rateLimited(`cursor-handoff:${key}`, 5, false)) return json({ error: "Too many hand-offs this hour. Try again later." }, 429);
    try {
      const input = server.cleanHandoff((await request.json().catch(() => ({}))) as Record<string, unknown>);
      console.info(`[admin] cursor hand-off for ${input.host || "a site"} (${server.cursorConfigured() ? "api" : "no key"})`);
      return json(await server.sendToCursor(input));
    } catch (error) {
      return json({ error: error instanceof Error ? error.message.slice(0, 200) : "Could not hand off." }, 400);
    }
  }

  // Round 15: QA score for a stored look (admin-only).
  if (route === "look-qa" && method === "GET") {
    const id = String(new URL(request.url).searchParams.get("id") ?? "");
    if (!/^[a-f0-9]{16}$/.test(id)) return json({ error: "Bad look id." }, 400);
    const { readSite } = await import("@/lib/pages.server");
    const site = await readSite(id);
    return json({ id, qa: site?.polish?.qa ?? null, name: site?.design?.name ?? site?.name ?? "" });
  }

  // Round 21: mailing list (secret admin path only; never public).
  if (route === "mailing" || route === "mailing.csv" || route.startsWith("mailing/")) {
    const { handleMailingAdmin } = await import("@/lib/mailing-list-admin.server");
    try {
      return await handleMailingAdmin(request, route, method);
    } catch (error) {
      const msg = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
      console.error(`[admin] ${route} failed: ${msg}`);
      return json({ error: "The mailing list did not answer. Try again." }, 500);
    }
  }

  // Round 20: customer portal records (hosting passwords encrypted, never returned).
  if (route === "customers" || route.startsWith("customer/") || route === "accounts" || route.startsWith("account/")) {
    const { handleCustomersAdmin } = await import("@/lib/portal/admin-api.server");
    try {
      return await handleCustomersAdmin(request, route, method);
    } catch (error) {
      const msg = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
      console.error(`[admin] ${route} failed: ${msg}`);
      return json({ error: "The customer store did not answer. Try again." }, 500);
    }
  }

  // r59: the control panel's Mail screen (what arrived at the install's address; answering it).
  if (route === "mail" || route.startsWith("mail/")) {
    try {
      const mail = await import("@/lib/admin-mail.server");
      const box = new URL(request.url).searchParams.get("box") === "sent" ? "sent" : "inbox";
      if (route === "mail" && method === "GET") {
        const result = await mail.listMail(box);
        return result.ok ? json({ rows: result.rows, address: result.address }) : json({ error: result.error }, 502);
      }
      if (route === "mail/send" && method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { to?: unknown; subject?: unknown; text?: unknown; in_reply_to?: unknown };
        const result = await mail.sendAdminMail({ to: String(body.to ?? ""), subject: String(body.subject ?? ""), text: String(body.text ?? ""), inReplyTo: typeof body.in_reply_to === "string" ? body.in_reply_to : undefined });
        return result.ok ? json({ ok: true, id: result.id }) : json({ error: result.error }, 400);
      }
      const one = route.match(/^mail\/([a-z0-9-]{8,80})$/i);
      if (one && method === "GET") {
        const result = await mail.readMail(box, one[1]!);
        return result.ok ? json({ mail: result.mail }) : json({ error: result.error }, 404);
      }
    } catch (error) {
      console.error(`[admin] ${route} failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
      return json({ error: "Mail did not answer. Try again." }, 500);
    }
    return notFound();
  }

  // r58: sites hosted on this install's own server (put a chosen look live on a domain, take it down).
  // r70: the shop. Prices Bob sets, and the orders with each step that was done.
  if (route === "shop" || route.startsWith("shop/")) {
    try {
      const shop = await import("@/lib/shop/shop.server");
      if (route === "shop" && method === "GET") {
        const open = await shop.shopOpen();
        return json({ prices: await shop.getPrices(), orders: await shop.listOrders(100), open });
      }
      if (route === "shop/prices" && method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        return json({ ok: true, prices: await shop.setPrices(body) });
      }
      const retry = route.match(/^shop\/orders\/([a-f0-9]{16})\/retry$/);
      if (retry && method === "POST") {
        const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(",")[0]!.trim();
        const order = await shop.fulfilOrder(retry[1]!, host ? `https://${host}` : new URL(request.url).origin);
        if (!order) return json({ error: "No such order." }, 404);
        return json({ ok: true, order });
      }
      return json({ error: "Not found." }, 404);
    } catch (error) {
      console.error(`[shop] admin ${route}: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
      return json({ error: "The shop could not be read. Is the database reachable?" }, 500);
    }
  }

  if (route === "hosting" || route.startsWith("hosting/")) {
    try {
      const hosting = await import("@/lib/hosting/hosted.server");
      const { dnsRecordsFor } = await import("@/lib/hosting/hosted");
      if (route === "hosting" && method === "GET") {
        const leadStore = await import("@/lib/leads.server");
        const recent = await leadStore.listLeads({ limit: 60 });
        const seen = new Set<string>();
        const choices = recent
          .flatMap((lead) => lead.picks.map((pick) => ({ look_id: pick.look_id, label: `${lead.source || lead.email} · ${pick.look}`, when: lead.created_at })))
          .filter((c) => c.look_id && !seen.has(c.look_id) && seen.add(c.look_id))
          .slice(0, 40);
        return json({ sites: await hosting.listHosted(), server_ip: hosting.serverIp(), folder: hosting.hostedDir(), choices });
      }
      if (route === "hosting" && method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { domain?: unknown; look_id?: unknown };
        const result = await hosting.putLive({ domain: String(body.domain ?? ""), lookId: String(body.look_id ?? "") });
        if (!result.ok) return json({ error: result.error }, 400);
        return json({ ok: true, site: result.site, dns: dnsRecordsFor(result.site.domain, hosting.serverIp()) });
      }
      // r68: register a domain for a buyer (practice system or real, by the server's setting), then put the look live on it.
      if (route === "hosting/register" && (method === "GET" || method === "POST")) {
        const reg = await import("@/lib/registrar/register.server");
        const { cleanBuyer, buyerProblems, priceLabel } = await import("@/lib/registrar/register");
        const { cleanDomain } = await import("@/lib/hosting/hosted");
        if (method === "GET") {
          const ready = reg.registerReady();
          const domain = cleanDomain(new URL(request.url).searchParams.get("domain") ?? "");
          if (!domain) return json({ ...ready });
          const price = ready.ready ? await reg.domainPrice(domain) : undefined;
          const { registrarCheckList } = await import("@/lib/registrar/index.server");
          const offer = (await registrarCheckList([domain]).catch(() => []))[0];
          return json({ ...ready, domain, state: offer?.state ?? "unknown", price: price?.ok ? { label: priceLabel(price.price, price.currency), premium: price.premium } : undefined, price_error: price && !price.ok ? price.error : undefined });
        }
        const body = (await request.json().catch(() => ({}))) as { domain?: unknown; look_id?: unknown; buyer?: unknown; confirm?: unknown };
        const domain = cleanDomain(String(body.domain ?? ""));
        const lookId = String(body.look_id ?? "");
        const buyer = cleanBuyer(body.buyer && typeof body.buyer === "object" ? (body.buyer as Record<string, unknown>) : {});
        if (!domain) return json({ error: "That is not a domain name." }, 400);
        const problems = buyerProblems(buyer);
        if (problems.length) return json({ error: problems.join(" ") }, 400);
        // The person pressing the button must have typed the name again: a real registration spends money and cannot be undone.
        if (cleanDomain(String(body.confirm ?? "")) !== domain) return json({ error: "Type the domain again to confirm." }, 400);
        const result = await reg.registerDomainFor({ domain, buyer, serverIp: hosting.serverIp(), privacy: true });
        let live: { ok: boolean; note: string } | undefined;
        if (result.ok && /^[a-f0-9]{16}$/.test(lookId)) {
          const put = await hosting.putLive({ domain, lookId });
          live = put.ok ? { ok: true, note: `The site's files are on this server for ${domain}.` } : { ok: false, note: put.error };
        }
        return json({ ok: result.ok, mode: result.mode, steps: result.steps, live }, result.ok ? 200 : 400);
      }
      const down = route.match(/^hosting\/([a-z0-9.-]+)\/down$/);
      if (down && method === "POST") {
        const ok = await hosting.takeDown(down[1]!);
        return ok ? json({ ok: true }) : json({ error: "No such site." }, 404);
      }
    } catch (error) {
      console.error(`[admin] ${route} failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
      return json({ error: "The hosted-sites store did not answer. Try again." }, 500);
    }
    return notFound();
  }

  // Round 18: reseller Sites (keyless white-label deployments). Keys are returned once on create/rotate only.
  if (route === "sites" || route.startsWith("site/")) {
    const sites = await import("@/lib/reseller/sites.server");
    try {
      if (route === "sites" && method === "GET") {
        const { publicAbsoluteBaseFrom, readPublicBaseEnv } = await import("@/lib/public-base");
        const origin = requestOrigin(request);
        const u = new URL(origin);
        const masterUrl = publicAbsoluteBaseFrom({ protocol: u.protocol, hostname: u.hostname, host: u.host, pathname: "/" }, undefined, readPublicBaseEnv());
        const { HOUSE_SITE_ID } = await import("@/lib/usage-meter.server");
        const house = await sites.usageFor(HOUSE_SITE_ID).catch(() => ({}));
        return json({ sites: await sites.listSites(), master_url: masterUrl.replace(/\/$/, ""), house_usage: house });
      }
      if (route === "sites" && method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const result = await sites.createSite(body);
        return result.ok ? json({ ok: true, site: result.site, key: result.key }) : json({ error: result.error }, 400);
      }
      const one = /^site\/([a-f0-9]{12})(?:\/(status|rotate))?$/.exec(route);
      if (one && method === "POST") {
        const id = one[1]!;
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        if (one[2] === "rotate") {
          const result = await sites.rotateSiteKey(id);
          return result ? json({ ok: true, site: result.site, key: result.key }) : json({ error: "No such site." }, 404);
        }
        if (one[2] === "status") {
          const status = String(body.status ?? "");
          if (!["active", "paused", "revoked"].includes(status)) return json({ error: "Bad status." }, 400);
          const site = await sites.setSiteStatus(id, status as "active" | "paused" | "revoked");
          return site ? json({ ok: true, site }) : json({ error: "No such site." }, 404);
        }
        const result = await sites.updateSite(id, body);
        return result.ok ? json({ ok: true, site: result.site }) : json({ error: result.error }, 400);
      }
    } catch (error) {
      console.error(`[admin] ${route} failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
      return json({ error: "The sites store did not answer. Try again." }, 500);
    }
    return notFound();
  }

  const leads = await import("@/lib/leads.server");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  try {
    if (route === "leads" && method === "GET") {
      const rows = await leads.listLeads(query);
      const { previewStoreInfo } = await import("@/lib/pages.server");
      return json({ leads: rows, total: await leads.countLeads(), store: leads.hasDurableStore() ? "postgres" : "memory", published: !isWorkspacePreview(), reply_webhook: (await (await import("@/lib/lead-mail.server")).ownLeadMail()) ? { configured: true } : await webhookState(), formcarry_backfill: Boolean(env("FORMCARRY_API_KEY")), preview_store: previewStoreInfo() });
    }
    if (route === "leads.csv" && method === "GET") {
      const rows = await leads.listLeads({ ...query, limit: 2000 });
      console.info(`[admin] csv export: ${rows.length} leads`);
      const stamp = new Date().toISOString().slice(0, 10);
      return new Response(leadsToCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="reimago-leads-${stamp}.csv"`, ...ADMIN_HEADERS } });
    }
    if (route === "leads/duplicates" && method === "GET") {
      const plan = await leads.planDuplicateRemovals();
      return json({ remove: plan.remove, keep: plan.keep });
    }
    if (route === "leads/dedupe" && method === "POST") {
      const plan = await leads.removeDuplicateLeads();
      const { writeAdminAudit } = await import("@/lib/admin-audit.server");
      await writeAdminAudit("leads.dedupe", `removed ${plan.deleted} duplicate lead(s), kept ${plan.keep}`);
      return json({ ok: true, removed: plan.deleted, kept: plan.keep });
    }
    if (route === "leads/demo-seed" && method === "POST") {
      if (env("ADMIN_DEMO_SEED") !== "1") return json({ error: "Not found." }, 404);
      const n = await leads.seedDemoLeads();
      return json({ ok: true, seeded: n });
    }
    const one = /^lead\/([a-f0-9]{24})$/.exec(route);
    if (one) {
      const id = one[1]!;
      if (method === "GET") {
        const lead = await leads.getLead(id);
        return lead ? json({ lead }) : json({ error: "No such lead." }, 404);
      }
      if (method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { status?: unknown; note?: unknown };
        const lead = await leads.updateLead(id, { status: typeof body.status === "string" ? body.status : undefined, note: typeof body.note === "string" ? body.note : undefined });
        return lead ? json({ lead }) : json({ error: "No such lead." }, 404);
      }
      if (method === "DELETE") {
        const lead = await leads.deleteLead(id);
        if (!lead) return json({ error: "No such lead." }, 404);
        const { writeAdminAudit } = await import("@/lib/admin-audit.server");
        if (lead.email) {
          const mailing = await import("@/lib/mailing-list.server");
          await mailing.markUnsubscribed(lead.email, "admin");
        }
        await writeAdminAudit("leads.delete", `deleted lead ${id}; mailing suppressed for the same email`);
        return json({ ok: true, id, unsubscribed: Boolean(lead.email) });
      }
    }
  } catch (error) {
    console.error(`[admin] ${route} failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
    return json({ error: "The lead store did not answer. Try again." }, 500);
  }
  return notFound();
}
