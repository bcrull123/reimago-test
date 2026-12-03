import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { lazy, Suspense } from "react";

const portalGate = createServerFn({ method: "GET" }).handler(async (): Promise<{ authed: boolean; loginMode: "password" | "code" }> => {
  const { readCookie, verifySession } = await import("@/lib/portal/auth.server");
  const { PORTAL_COOKIE } = await import("@/lib/portal/types");
  const { getRequestHeader, setResponseHeader } = await import("@tanstack/react-start/server");
  try {
    setResponseHeader("x-robots-tag", "noindex, nofollow, noarchive");
  } catch {
    /* best effort */
  }
  const { portalLoginMode } = await import("@/lib/portal/auth.server");
  return { authed: verifySession(readCookie(getRequestHeader("cookie") ?? "", PORTAL_COOKIE)).ok, loginMode: portalLoginMode() };
});

const PortalApp = lazy(() => import("@/components/portal/portal-app").then((m) => ({ default: m.PortalApp })));

export const Route = createFileRoute("/portal/")({
  loader: async () => portalGate(),
  head: () => ({ meta: [{ title: "Your site" }, { name: "robots", content: "noindex, nofollow, noarchive" }] }),
  component: PortalPage,
});

function PortalPage() {
  const { authed, loginMode } = Route.useLoaderData();
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <PortalApp authed={authed} loginMode={loginMode} />
    </Suspense>
  );
}
