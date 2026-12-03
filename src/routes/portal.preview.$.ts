import { createFileRoute } from "@tanstack/react-router";

const run = async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
  const { handlePortalPreview } = await import("@/lib/portal/api.server");
  const splat = params._splat ?? "";
  const slash = splat.indexOf("/");
  const vid = (slash === -1 ? splat : splat.slice(0, slash)).replace(/[^a-z0-9]/gi, "");
  const rel = slash === -1 ? "index.html" : splat.slice(slash + 1);
  return handlePortalPreview(request, vid, rel);
};

export const Route = createFileRoute("/portal/preview/$")({
  server: { handlers: { GET: run } },
});
