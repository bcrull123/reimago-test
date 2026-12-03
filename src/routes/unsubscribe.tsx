import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { SiteShell } from "@/components/site-shell";

const applyUnsubscribe = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ t: typeof input === "object" && input && "t" in input && typeof (input as { t?: unknown }).t === "string" ? (input as { t: string }).t : "" }))
  .handler(async ({ data }): Promise<{ ok: boolean; message: string }> => {
    const { verifyUnsubscribeToken, markUnsubscribed } = await import("@/lib/mailing-list.server");
    const checked = verifyUnsubscribeToken(data.t);
    if (!checked.ok) return { ok: false, message: checked.error };
    const result = await markUnsubscribed(checked.email, "token");
    if (!result.ok) return { ok: false, message: result.error };
    return { ok: true, message: "You are unsubscribed. We will not email you tips or offers from this list again. Service messages about your own preview or site are separate and are not affected." };
  });

export const Route = createFileRoute("/unsubscribe")({
  validateSearch: (search: Record<string, unknown>) => ({ t: typeof search.t === "string" ? search.t : "" }),
  loaderDeps: ({ search }) => ({ t: search.t }),
  loader: async ({ deps }) => applyUnsubscribe({ data: { t: deps.t } }),
  head: () => ({ meta: [{ title: "Unsubscribe" }, { name: "robots", content: "noindex, nofollow, noarchive" }] }),
  component: UnsubscribePage,
});

function UnsubscribePage() {
  const data = Route.useLoaderData();
  return (
    <SiteShell>
      <main className="mx-auto max-w-lg px-4 py-16" data-unsubscribe-page data-unsubscribe-ok={data.ok ? "yes" : "no"}>
        <h1 className="font-display text-3xl text-ink">{data.ok ? "You’re unsubscribed" : "This link is not valid"}</h1>
        <p className="mt-4 text-sm text-muted">{data.message}</p>
      </main>
    </SiteShell>
  );
}
