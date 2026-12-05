import { createFileRoute } from "@tanstack/react-router";

/**
 * r58: the web server (Caddy, on-demand HTTPS) asks this before it gets a certificate for a name:
 * 200 = the domain is a site hosted on this install, 404 = it is not. Nothing else is said.
 */
export const Route = createFileRoute("/hosting/ask")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const domain = new URL(request.url).searchParams.get("domain") ?? "";
        const { isHosted } = await import("@/lib/hosting/hosted.server");
        const ok = await isHosted(domain).catch(() => false);
        return new Response(ok ? "ok" : "no", { status: ok ? 200 : 404, headers: { "cache-control": "no-store" } });
      },
    },
  },
});
