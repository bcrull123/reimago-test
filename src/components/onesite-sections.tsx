import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { DOMAINS, HOSTING, PRICING_AS_OF, RESELLER_GUIDE, WHITE_LABEL } from "@/lib/onesite-pricing";

/**
 * Sections of the ONEsite home page (look "onesite") that sit between the three steps and the footer:
 * a line under the headline, How it works, and Pricing with white label first.
 * Copy is plain on purpose (short words, short sentences) and makes no income claims.
 * Prices come from src/lib/onesite-pricing.ts and are PROPOSED until Bob confirms them.
 */

/** One line under the headline: the white-label offer, with a jump to its pricing. */
export function WhiteLabelLine() {
  return (
    <p className="mx-auto mt-5 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-border bg-surface px-4 py-2 text-sm text-fg" data-white-label-line>
      <span className="font-semibold text-ink">White label:</span>
      <span>put your own name on it and sell it to your customers.</span>
      <Link to="/" hash="white-label" className="font-semibold text-primary underline-offset-4 hover:underline">
        See how
      </Link>
    </p>
  );
}

const OWN_SITE = [
  { n: "1", title: "Enter a website", body: "Type in a site you own, or tell us about a new business. Add a note on what should change." },
  { n: "2", title: "Get two designs", body: "In a few minutes you see two finished homepages, each designed from scratch, made from the site's own words and photos." },
  { n: "3", title: "Pick one and go live", body: "We build every page in the look you choose. You ask for changes any time and approve them before they publish." },
] as const;

const RESELL = [
  { n: "1", title: "Try it on a real site", body: "Run any local business through the builder so you know what your customers will get." },
  { n: "2", title: "Set up your brand", body: "Pick a business name, a color and a logo. It takes a few minutes." },
  { n: "3", title: "Open your storefront", body: "You get your own site with your name on it. Use a ONEsite address or your own domain." },
  { n: "4", title: "Sign customers and keep them", body: "Their site goes live on real hosting. When they want a change, you make it with AI and publish it." },
] as const;

function StepList({ steps }: { steps: readonly { n: string; title: string; body: string }[] }) {
  return (
    <ol className="mt-5 space-y-4">
      {steps.map((s) => (
        <li key={s.n} className="flex gap-4">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-light text-sm font-semibold text-ink" aria-hidden>
            {s.n}
          </span>
          <div>
            <p className="text-base font-semibold text-ink">{s.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted">{s.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-20" data-onesite-how>
      <div className="mx-auto max-w-6xl px-4 pt-16 sm:px-6 sm:pt-20">
        <h2 className="text-[1.9rem] font-bold leading-[1.1] tracking-[-0.02em] text-ink sm:text-[2.4rem]">How it works</h2>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted sm:text-[17px]">There are two ways to use ONEsite. Get a new site for your own business, or sell sites to other people under your own name.</p>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          <article className="night-glass rounded-2xl p-6 sm:p-7">
            <p className="text-xs font-semibold uppercase tracking-eyebrow text-primary">For your own site</p>
            <h3 className="mt-2 text-xl font-semibold text-ink">A new website without the work</h3>
            <StepList steps={OWN_SITE} />
          </article>
          <article id="white-label" className="night-glass scroll-mt-24 rounded-2xl p-6 sm:p-7" data-onesite-white-label>
            <p className="text-xs font-semibold uppercase tracking-eyebrow text-primary">White label</p>
            <h3 className="mt-2 text-xl font-semibold text-ink">Sell it as your own business</h3>
            <StepList steps={RESELL} />
          </article>
        </div>
      </div>
    </section>
  );
}

function Points({ points }: { points: string[] }) {
  return (
    <ul className="mt-5 space-y-2.5 text-sm text-fg">
      {points.map((p) => (
        <li key={p} className="flex gap-2.5">
          <Check className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={2.5} aria-hidden />
          <span>{p}</span>
        </li>
      ))}
    </ul>
  );
}

export function Pricing({ contactEmail }: { contactEmail: string }) {
  const ask = contactEmail ? `mailto:${contactEmail}?subject=${encodeURIComponent("White label: I want to become a reseller")}` : "";
  return (
    <section id="pricing" className="scroll-mt-20" data-onesite-pricing>
      <div className="mx-auto max-w-6xl px-4 pb-20 pt-16 sm:px-6 sm:pt-20">
        <h2 className="text-[1.9rem] font-bold leading-[1.1] tracking-[-0.02em] text-ink sm:text-[2.4rem]">Pricing</h2>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted sm:text-[17px]">Trying the builder is free. You pay when a site goes live.</p>

        <h3 className="mt-10 text-xl font-semibold text-ink">White label, for resellers</h3>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{RESELLER_GUIDE} What you earn depends on the customers you bring in.</p>
        <div className="mt-5 grid gap-5 md:grid-cols-2" data-pricing-white-label>
          {WHITE_LABEL.map((plan) => (
            <article key={plan.name} className={`night-glass flex flex-col rounded-2xl p-6 sm:p-7 ${plan.featured ? "ring-2 ring-primary" : ""}`}>
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-lg font-semibold text-ink">{plan.name}</h4>
                {plan.featured ? <span className="rounded-full bg-brand-light px-2.5 py-1 text-xs font-semibold text-ink">Most room to grow</span> : null}
              </div>
              <p className="mt-3 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-ink">{plan.price}</span>
                <span className="text-sm text-muted">{plan.per}</span>
              </p>
              <p className="mt-1 text-sm font-medium text-fg">plus {plan.perSite}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted">{plan.blurb}</p>
              <Points points={plan.points} />
              <div className="mt-6 flex flex-wrap gap-3 pt-1">
                <Link to="/" hash="start" className="cta-primary inline-flex h-11 items-center justify-center rounded-lg px-5 text-sm font-semibold">
                  Try it first, free
                </Link>
                {ask ? (
                  <a href={ask} className="inline-flex h-11 items-center justify-center rounded-lg border border-border px-5 text-sm font-medium text-ink hover:bg-surface-2">
                    Ask about reselling
                  </a>
                ) : null}
              </div>
            </article>
          ))}
        </div>

        <h3 className="mt-14 text-xl font-semibold text-ink">Hosting for your own site</h3>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">Your site lives on fast hosting with email. Pick the size that fits.</p>
        <div className="mt-5 grid gap-5 md:grid-cols-3" data-pricing-hosting>
          {HOSTING.map((plan) => (
            <article key={plan.name} className={`night-glass rounded-2xl p-6 ${plan.featured ? "ring-2 ring-primary" : ""}`}>
              <h4 className="text-lg font-semibold text-ink">{plan.name}</h4>
              <p className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight text-ink">{plan.price}</span>
                <span className="text-sm text-muted">{plan.per}</span>
              </p>
              <Points points={plan.points} />
            </article>
          ))}
        </div>

        <h3 className="mt-14 text-xl font-semibold text-ink">Domain names</h3>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">Register a new name when you build, or keep the one you have.</p>
        <div className="night-glass mt-5 max-w-xl overflow-x-auto rounded-2xl" data-pricing-domains>
          <table className="w-full min-w-[20rem] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-eyebrow text-faint">
                <th scope="col" className="px-6 py-3 font-medium">Ending</th>
                <th scope="col" className="px-6 py-3 font-medium">Price a year</th>
              </tr>
            </thead>
            <tbody>
              {DOMAINS.map((d) => (
                <tr key={d.tld} className="border-b border-border last:border-0">
                  <th scope="row" className="px-6 py-3 font-semibold text-ink">{d.tld}</th>
                  <td className="px-6 py-3 text-fg">{d.price}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-faint">Prices as of {PRICING_AS_OF}. Hosting and domains are provided by WebHero.</p>
      </div>
    </section>
  );
}
