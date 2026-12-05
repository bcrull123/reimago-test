import { createFileRoute } from "@tanstack/react-router";
import { BusinessPage } from "@/components/business-page";

export const Route = createFileRoute("/business")({
  head: () => ({ meta: [{ title: "Get a business like this" }] }),
  component: BusinessPage,
});
