import { createFileRoute } from "@tanstack/react-router";
import { OrderPage } from "@/components/order-page";

export const Route = createFileRoute("/order/")({
  validateSearch: (search: Record<string, unknown>) => ({ look: typeof search.look === "string" ? search.look : "" }),
  head: () => ({ meta: [{ title: "Get your own domain" }, { name: "robots", content: "noindex, nofollow" }] }),
  component: Page,
});

function Page() {
  const { look } = Route.useSearch();
  return <OrderPage lookId={look} />;
}
