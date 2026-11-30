import { createFileRoute } from "@tanstack/react-router";

/** Round 18 — the master's server-to-server API for keyless reseller sites (src/lib/reseller/master-api.server.ts). */
const run = async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
  const { handleSiteApi } = await import("@/lib/reseller/master-api.server");
  return handleSiteApi(request, params._splat ?? "");
};

export const Route = createFileRoute("/api/site/v1/$")({
  server: { handlers: { GET: run, POST: run } },
});
