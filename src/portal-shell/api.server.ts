/**
 * Portal-shell HTTP routes (account, billing, DNS, step-up).
 * Mounted from the existing /portal/api handler; uses the same session + CSRF.
 */
import { hashIp } from "@/lib/portal/crypto.ts";
import { changePassword, clientIp, readCookie, requestSecure, resolveActor } from "@/lib/portal/auth.server.ts";
import { getAccount, listSites, updateAccountProfile, writeAudit } from "@/lib/portal/db.server.ts";
import { verifyPassword } from "@/lib/admin-password.ts";
import { CARD_NEVER_HERE, resolveBillingProvider, BILLING_NOT_READY } from "./billing.ts";
import { getBillingConsent, saveBillingConsent } from "./billing-consent.server.ts";
import { ownedZones, parseDnsType, zoneAllowed } from "./dns.ts";
import { resolveDnsProvider } from "./dns-provider.ts";
import {
  STEPUP_COOKIE,
  clearedStepupCookie,
  issueStepupToken,
  stepupCookie,
  stepupRateKey,
  stepupRateLimited,
  verifyStepupToken,
} from "./stepup.ts";

type Actor = NonNullable<Awaited<ReturnType<typeof resolveActor>>>;

const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "x-robots-tag": "noindex, nofollow" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
};

function hasStepup(request: Request, accountId: string): boolean {
  return verifyStepupToken(readCookie(request.headers.get("cookie"), STEPUP_COOKIE), accountId);
}

async function audit(actor: Actor, action: string, detail: string, ip: string) {
  await writeAudit(actor.customerId || "", "customer", action, detail, hashIp(ip)).catch(() => undefined);
}

export function isPortalShellRoute(route: string): boolean {
  return route === "account" || route.startsWith("account/") || route === "billing" || route.startsWith("billing/") || route === "dns" || route.startsWith("dns/") || route === "stepup";
}

export async function handlePortalShellApi(request: Request, route: string, method: string, actor: Actor): Promise<Response> {
  const ip = clientIp(request);
  const secure = requestSecure(request);

  if (route === "account" && method === "GET") {
    let phone = "";
    if (actor.accountId) {
      const acc = await getAccount(actor.accountId);
      phone = acc?.phone ?? "";
    }
    const billing = resolveBillingProvider();
    const consent = actor.accountId ? await getBillingConsent(actor.accountId) : undefined;
    const subscription = actor.accountId ? await billing.getSubscription(actor.accountId) : undefined;
    const methods = actor.accountId && billing.connected ? await billing.listPaymentMethods(actor.accountId) : [];
    const invoices = actor.accountId && billing.connected ? await billing.listInvoices(actor.accountId) : [];
    return json({
      account: { name: actor.name, email: actor.email, phone, has_password: Boolean(actor.accountId) },
      billing: {
        connected: billing.connected,
        label: billing.connected ? billing.label : BILLING_NOT_READY,
        note: CARD_NEVER_HERE,
        subscription,
        payment_methods: methods,
        invoices,
        consent: consent ?? { renewal_terms: "", consented: false, consented_at: "" },
      },
    });
  }

  if (route === "account" && method === "POST") {
    if (!actor.accountId) return json({ error: "Sign in with your registered account to update these details." }, 400);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const name = typeof body.name === "string" ? body.name : undefined;
    const email = typeof body.email === "string" ? body.email : undefined;
    const phone = typeof body.phone === "string" ? body.phone : undefined;
    const current = typeof body.current_password === "string" ? body.current_password : "";
    const acc = await getAccount(actor.accountId);
    if (!acc) return json({ error: "Sign in required." }, 401);
    const emailChanging = email !== undefined && email.trim().toLowerCase() !== acc.email;
    if (emailChanging) {
      if (!current) return json({ error: "Enter your current password to change the email on this account." }, 400);
      const ok = await verifyPassword(current, acc.password_hash);
      if (!ok) {
        await audit(actor, "account.email_denied", "email change: password did not match", ip);
        return json({ error: "That password is not correct." }, 400);
      }
    }
    try {
      const next = await updateAccountProfile(actor.accountId, { name, email, phone });
      if (!next) return json({ error: "Could not update the account." }, 400);
      await audit(actor, "account.update", emailChanging ? "name/contact updated, email changed" : "name/contact updated", ip);
      return json({ ok: true, account: { name: next.name, email: next.email, phone: next.phone ?? "", has_password: true } });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : "Could not update the account." }, 400);
    }
  }

  if (route === "account/password" && method === "POST") {
    if (!actor.accountId) return json({ error: "Password changes are for registered accounts." }, 400);
    const body = (await request.json().catch(() => ({}))) as { current?: unknown; next?: unknown; confirm?: unknown };
    const result = await changePassword({
      accountId: actor.accountId,
      current: typeof body.current === "string" ? body.current : "",
      next: typeof body.next === "string" ? body.next : "",
      confirm: typeof body.confirm === "string" ? body.confirm : "",
    });
    if (!result.ok) return json({ error: result.error }, result.status);
    await audit(actor, "account.password", "password changed", ip);
    return json({ ok: true });
  }

  if (route === "billing/consent" && method === "POST") {
    if (!actor.accountId) return json({ error: "Sign in with your registered account." }, 400);
    const body = (await request.json().catch(() => ({}))) as { renewal_terms?: unknown; consented?: unknown };
    const consent = await saveBillingConsent({
      accountId: actor.accountId,
      renewal_terms: typeof body.renewal_terms === "string" ? body.renewal_terms : "",
      consented: body.consented === true,
    });
    await audit(actor, "billing.consent", consent.consented ? "renewal terms accepted" : "renewal terms saved without consent", ip);
    return json({ ok: true, consent });
  }

  if (route === "billing/setup" && method === "POST") {
    if (!actor.accountId) return json({ error: "Sign in with your registered account." }, 400);
    const result = await resolveBillingProvider().createSetupSession(actor.accountId);
    if (!result.ok) return json({ error: result.error }, 501);
    return json({ ok: true, url: result.session.url });
  }

  if (route === "billing/cancel" && method === "POST") {
    if (!actor.accountId) return json({ error: "Sign in with your registered account." }, 400);
    const result = await resolveBillingProvider().cancelSubscription(actor.accountId);
    if (!result.ok) return json({ error: result.error }, result.error.includes("not set up") ? 501 : 400);
    await audit(actor, "billing.cancel", "subscription cancel requested", ip);
    return json({ ok: true });
  }

  if (route === "stepup" && method === "POST") {
    if (!actor.accountId) return json({ error: "Sign in with your registered account to manage DNS." }, 400);
    if (stepupRateLimited(stepupRateKey(actor.accountId, ip))) {
      await audit(actor, "dns.stepup_rate", "too many password attempts", ip);
      return json({ error: "Too many attempts. Try again in a little while." }, 429);
    }
    const body = (await request.json().catch(() => ({}))) as { password?: unknown };
    const password = typeof body.password === "string" ? body.password : "";
    const acc = await getAccount(actor.accountId);
    if (!acc) return json({ error: "Sign in required." }, 401);
    const ok = await verifyPassword(password, acc.password_hash);
    if (!ok) {
      await audit(actor, "dns.stepup_fail", "password did not match", ip);
      return json({ error: "That password is not correct." }, 400);
    }
    const token = issueStepupToken(actor.accountId);
    await audit(actor, "dns.stepup_ok", "DNS step-up granted", ip);
    return json({ ok: true, expires_in: 600 }, 200, [stepupCookie(token, secure)]);
  }

  if (route === "dns" && method === "GET") {
    const zones = actor.customerId ? ownedZones(await listSites(actor.customerId)) : [];
    const provider = resolveDnsProvider();
    const stepped = Boolean(actor.accountId && hasStepup(request, actor.accountId));
    if (!stepped) {
      return json({ ok: true, needs_stepup: true, connected: provider.connected, label: provider.label, zones });
    }
    const want = new URL(request.url).searchParams.get("zone") || zones[0] || "";
    if (want && !zoneAllowed(want, zones)) return json({ error: "That domain is not on your account." }, 403);
    if (want && provider.connected && provider.id === "memory" && (await import("@/lib/env.server")).env("DNS_DEMO_SEED") === "1") {
      const { seedDemoDnsZone } = await import("./dns-memory.ts");
      await seedDemoDnsZone(provider, want);
    }
    const records = want && provider.connected ? await provider.listRecords(want) : [];
    return json({
      ok: true,
      needs_stepup: false,
      connected: provider.connected,
      label: provider.connected ? provider.label : "DNS is not connected yet",
      zones,
      zone: want,
      records,
    });
  }

  if (route === "dns" && method === "POST") {
    if (!actor.accountId || !hasStepup(request, actor.accountId)) return json({ error: "Re-enter your password to manage DNS." }, 403);
    if (!actor.customerId) return json({ error: "No site is linked to this account." }, 400);
    const zones = ownedZones(await listSites(actor.customerId));
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const zone = typeof body.zone === "string" ? body.zone : "";
    if (!zoneAllowed(zone, zones)) return json({ error: "That domain is not on your account." }, 403);
    const provider = resolveDnsProvider();
    const op = body.op === "update" || body.op === "delete" || body.op === "add" ? body.op : "";
    if (!op) return json({ error: "Choose add, update, or delete." }, 400);
    const change =
      op === "add"
        ? { op, zone, name: String(body.name ?? "@"), type: parseDnsType(body.type) ?? "A", value: String(body.value ?? ""), ttl: typeof body.ttl === "number" ? body.ttl : undefined, priority: typeof body.priority === "number" ? body.priority : undefined }
        : op === "update"
          ? { op, zone, id: String(body.id ?? ""), name: typeof body.name === "string" ? body.name : undefined, type: parseDnsType(body.type), value: typeof body.value === "string" ? body.value : undefined, ttl: typeof body.ttl === "number" ? body.ttl : undefined, priority: typeof body.priority === "number" ? body.priority : undefined }
          : { op, zone, id: String(body.id ?? ""), confirmSensitive: body.confirm_sensitive === true };
    if (op !== "delete" && op === "add" && !parseDnsType(body.type)) return json({ error: "Choose a record type (A, AAAA, CNAME, MX, TXT, NS, SRV or CAA)." }, 400);
    const result = await provider.apply(change as never);
    if (!result.ok) {
      await audit(actor, `dns.${op}_fail`, result.error, ip);
      return json({ error: result.error, needs_confirm: "needsConfirm" in result ? result.needsConfirm : false }, result.needsConfirm ? 409 : 400);
    }
    await audit(actor, `dns.${op}`, `${op} on ${zone}`, ip);
    return json({ ok: true, records: result.records });
  }

  if (route === "stepup" && method === "DELETE") {
    return json({ ok: true }, 200, [clearedStepupCookie(secure)]);
  }

  return json({ error: "Not found." }, 404);
}

export { clearedStepupCookie };
