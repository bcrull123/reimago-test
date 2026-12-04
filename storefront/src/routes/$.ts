import { createFileRoute } from "@tanstack/react-router";
import { forward } from "../lib/forward";

const run = ({ request }: { request: Request }) => forward(request);

/** Every address on this site is answered by the engine (src/lib/forward.ts). */
export const Route = createFileRoute("/$")({
  server: { handlers: { GET: run, POST: run, PUT: run, PATCH: run, DELETE: run, HEAD: run, OPTIONS: run } },
});
