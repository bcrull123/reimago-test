import { Link } from "@tanstack/react-router";
import { Bot, Globe, MessageSquareText, Palette, Store, Wrench } from "lucide-react";
import { useBrand } from "@/components/brand-context";

/**
 * The reseller pitch on the master's front (look "onesite"). It sits around the working form, not instead of
 * it: a visitor runs a real site through the builder first, then reads what reselling it would take.
 *
 * Copy rules for this file:
 *   - Say what the product does and what the reseller does. No income figures, no "earn up to", no promises
 *     about results: what someone earns depends on the customers they bring in.
 *   - No prices until billing exists.
 *   - Written for a person starting out, not for an agency.
 */
export const PITCH_HERO = {
  title: "Start a web design business. AI does the building.",
  lede: "Run a real website through it right now. If you like what comes back, offer the same thing to customers under your own name.",
} as const;

const PATH = [
  { n: "01", title: "Try it on a real site", body: "Use the form above on any business you know. In about two minutes you get three finished homepage looks made from that site's own words and photos." },
  { n: "02", title: "Build your brand", body: "A short setup gives your business a name, a color and a logo. The builder that makes customer sites makes yours too." },
  { n: "03", title: "Open your storefront", body: "Your own site address, with your name on it. Pick a new domain and hosting, or point a domain you already own." },
  { n: "04", title: "Win a customer, keep the customer", body: "Their finished site goes live on real hosting. When they want a change, they ask, and you make it with AI and publish it." },
] as const;

const INCLUDED = [
  { Icon: Store, title: "A storefront in your name", body: "Visitors see your brand, your contact details and your terms. Nothing on it points back to us." },
  { Icon: Bot, title: "The AI builder", body: "It reads a customer's current site, writes the copy, picks the photos and designs three looks to choose from." },
  { Icon: Globe, title: "Domains and hosting", body: "Customer sites are plain, fast files on real hosting, so there is no server for you to run." },
  { Icon: MessageSquareText, title: "A customer portal", body: "Each customer signs in to ask for changes. You review a preview and publish only when it is right." },
  { Icon: Wrench, title: "Ongoing maintenance", body: "Updates are where the steady work is. You do them with AI, which is how you get good at it." },
  { Icon: Palette, title: "No design or code background", body: "If you can describe what a business does and what should change, you can run this." },
] as const;

export function ResellerPitch() {
  const brand = useBrand();
  const ask = brand.contactEmail
    ? `mailto:${brand.contactEmail}?subject=${encodeURIComponent("I want to become a reseller")}&body=${encodeURIComponent("My name:\nThe site I tried it on:\nWhere I would sell this:")}`
    : "";
  return (
    <section id="resell" className="scroll-mt-20" data-reseller-pitch>
      <div className="mx-auto max-w-6xl px-4 pt-16 sm:px-6 sm:pt-20">
        <p className="text-xs font-medium uppercase tracking-eyebrow text-[color-mix(in_srgb,var(--brand)_70%,white)]">Become a reseller</p>
        <h2 className="mt-3 max-w-3xl text-[1.9rem] font-bold leading-[1.1] tracking-[-0.02em] text-white sm:text-[2.4rem]">
          Sell websites under your own name. We run everything behind it.
        </h2>
        <p className="mt-4 max-w-3xl text-[15px] leading-relaxed text-muted sm:text-[17px]">
          You find the customers and look after them. {brand.name} supplies the builder, the hosting and the tools. It is a real
          business you can start without a design or coding background, and you learn AI by using it on paid work.
        </p>

        <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-pitch-path>
          {PATH.map((step) => (
            <li key={step.n} className="night-glass flex flex-col rounded-2xl p-5">
              <span className="font-mono text-sm text-[color-mix(in_srgb,var(--brand)_75%,white)]">{step.n}</span>
              <h3 className="mt-4 text-lg font-medium text-white">{step.title}</h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{step.body}</p>
            </li>
          ))}
        </ol>

        <h3 className="mt-16 text-2xl font-bold leading-tight text-white sm:text-3xl">What you get</h3>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-pitch-included>
          {INCLUDED.map(({ Icon, title, body }) => (
            <article key={title} className="night-glass rounded-2xl p-5">
              <Icon className="size-7 text-fg/90" strokeWidth={1.5} aria-hidden />
              <h4 className="mt-5 text-base font-medium text-white">{title}</h4>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{body}</p>
            </article>
          ))}
        </div>

        <div className="night-glass mt-16 grid gap-6 rounded-3xl p-7 sm:p-10 md:grid-cols-[1fr_auto] md:items-center" data-pitch-cta>
          <div>
            <h3 className="text-2xl font-bold leading-tight text-white sm:text-3xl">See it work before you decide.</h3>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
              Run one site through the builder. It is free and nothing on the live site changes. What you earn as a reseller
              depends on the customers you bring in, so we make no income promises.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row md:flex-col">
            <Link to="/" hash="start" className="cta-primary inline-flex h-11 items-center justify-center rounded-lg px-5 text-sm font-semibold text-white" data-pitch-try>
              Try it on a real site
            </Link>
            {ask ? (
              <a href={ask} className="inline-flex h-11 items-center justify-center rounded-lg border border-white/25 px-5 text-sm font-medium text-white hover:bg-white/5" data-pitch-ask>
                Ask about reselling
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
