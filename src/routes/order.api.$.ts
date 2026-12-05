import { createFileRoute } from "@tanstack/react-router";

const run = async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
  const { handleOrderApi } = await import("@/lib/shop/api.server");
  return handleOrderApi(request, params._splat ?? "");
};

export const Route = createFileRoute("/order/api/$")({
  server: { handlers: { GET: run, POST: run } },
});
