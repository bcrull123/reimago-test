import { createFileRoute } from "@tanstack/react-router";

const run = async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
  const { handlePortalApi } = await import("@/lib/portal/api.server");
  return handlePortalApi(request, params._splat ?? "");
};

export const Route = createFileRoute("/portal/api/$")({
  server: { handlers: { GET: run, POST: run } },
});
