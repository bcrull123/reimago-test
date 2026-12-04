import { createFileRoute } from "@tanstack/react-router";
import { forward } from "../lib/forward";

const run = ({ request }: { request: Request }) => forward(request);

/** The home page is answered by the engine too. The component only shows if the server handler is bypassed. */
export const Route = createFileRoute("/")({
  server: { handlers: { GET: run, POST: run, HEAD: run } },
  component: () => <p style={{ font: "16px system-ui", margin: "20vh auto", maxWidth: "30rem", padding: "0 1rem" }}>This site is not available right now. Please try again in a minute.</p>,
});
