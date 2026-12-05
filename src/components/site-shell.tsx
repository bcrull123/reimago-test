import type { CSSProperties, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useBrand } from "@/components/brand-context";
import { hasContact, isPitchLook, isReimagoLook, type SiteBrand } from "@/lib/site-brand";
import { OnesiteLogo } from "@/components/onesite-logo";
import { FOOTER_LINKS } from "@/lib/onesite-pricing";

export function Wordmark({ className = "size-[250px]" }: { className?: string }) {
  return (
    <img
      src="/reimago-logo.png"
      alt="reimago.ai"
      width={250}
      height={250}
      className={className}
    />
  );
}

const linkClass = "rounded-md px-3 py-2 text-sm text-white/75 transition-colors hover:text-white";

/** Round 19: the Reimago mark — a blue-gradient "R" (mockup). Only on a site wearing the Reimago look. */
function HouseMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" data-house-mark>
      <defs>
        <linearGradient id="rmg-mark" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4fd1ff" />
          <stop offset="0.55" stopColor="#3b6cff" />
          <stop offset="1" stopColor="#6d3cf0" />
        </linearGradient>
      </defs>
      <path d="M7 5h10.5a7.5 7.5 0 0 1 2.6 14.53L26 27h-7.2l-5-6.5H13V27H7z" fill="url(#rmg-mark)" />
      <path d="M13 10.5h4.2a2.3 2.3 0 0 1 0 4.6H13z" fill="#171c26" />
      <path d="M7 27 15.8 15.6" stroke="#171c26" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

/** The brand's mark: its uploaded logo, the house "R" on the master, or the site's initial in its own color. */
export function BrandMark({ className = "size-8" }: { className?: string }) {
  const brand = useBrand();
  if (brand.logoUrl) return <img src={brand.logoUrl} alt="" width={120} height={36} className="h-10 w-auto max-h-11 max-w-[9rem] object-contain object-left sm:h-11" />;
  if (isReimagoLook(brand)) return <HouseMark className={className} />;
  const initial = (brand.name.trim()[0] ?? "•").toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`${className} inline-flex items-center justify-center rounded-lg text-base font-bold text-white`}
      style={{ background: `linear-gradient(135deg, ${brand.color}, color-mix(in srgb, ${brand.color} 55%, #7c3aed))` }}
      data-site-mark
    >
      {initial}
    </span>
  );
}

/** The name in the header and footer: "Reimago" on the Reimago look (mockup), the site's own name otherwise. */
function brandDisplayName(brand: SiteBrand): string {
  return isReimagoLook(brand) ? "Reimago" : brand.name;
}

export function SiteShell({ children, night = false }: { children: ReactNode; night?: boolean }) {
  const brand = useBrand();
  const name = brandDisplayName(brand);
  const reimago = isReimagoLook(brand);
  const pitch = isPitchLook(brand);
  const contact = reimago ? "sales@reimago.ai" : brand.contactEmail;
  // Round 19: the home page is the dark "night" design. The master's home uses a mockup blue for --brand; a reseller
  // keeps its own color everywhere.
  const color = night && reimago ? "#3b6cff" : brand.color;
  // r44 "bold": the page is the brand color, so the accents (everything that reads --brand) turn black and the
  // color itself moves to --page. See styles.css, [data-theme="bold"].
  const bold = !reimago && brand.theme === "bold";
  /** r74: the install's own line in the middle of the header (and its smaller second line), linking to /business. */
  const housePitch = !reimago && !pitch && brand.copy?.pitch ? brand.copy.pitch.split("|").map((t) => t.trim()).filter(Boolean).slice(0, 2) : null;
  return (
    <div
      className={`min-h-screen bg-bg text-fg ${night ? "theme-night" : ""}`}
      style={(bold ? { ["--brand" as string]: "#111111", ["--page" as string]: brand.color } : { ["--brand" as string]: color }) as CSSProperties}
      data-theme={bold ? "bold" : undefined}
      data-reseller={reimago ? undefined : "1"}
      data-look={reimago ? "reimago" : pitch ? "onesite" : "plain"}
      data-house={night && reimago ? "" : undefined}
      data-night={night ? "1" : undefined}
    >
      <header className={night ? "relative z-30 text-white" : "bg-[#171c26] text-white"}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr]">
          <Link to="/" className="inline-flex min-w-0 items-center gap-2.5 text-lg font-semibold tracking-tight text-white" data-site-header-brand>
            {pitch && !brand.logoUrl ? (
              <>
                <OnesiteLogo className="h-9 w-auto" />
                <span className="sr-only" data-site-name>{name}</span>
              </>
            ) : (
              <>
                <BrandMark />
                <span className="truncate" data-site-name>{name}</span>
              </>
            )}
          </Link>
          {housePitch ? (
            // r74 (Bob: "Put this at the top… Be your own Bob. Get a business like this. Under that line say:
            // You are in business in 5 minutes"): one line that is a link to the business page, in place of the
            // two header links (they are in the footer now).
            <a href="/business" className="hidden min-w-0 flex-col items-center text-center leading-tight md:flex" data-house-pitch>
              <span className="rounded-full bg-[#141414] px-4 py-1.5 text-[15px] font-semibold text-[var(--page,#ffc400)] lg:text-base" data-house-pitch-line>{housePitch[0]}</span>
              {housePitch[1] ? <span className="mt-1 text-[13px] font-semibold text-black" data-house-pitch-sub>{housePitch[1]}</span> : null}
            </a>
          ) : (
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            <Link to="/" hash="how-it-works" className={linkClass}>
              How it works
            </Link>
            {pitch ? (
              <>
                <Link to="/" hash="white-label" className={linkClass}>
                  White label
                </Link>
                <Link to="/" hash="pricing" className={linkClass}>
                  Pricing
                </Link>
              </>
            ) : (
              <Link to="/" hash="rebuild" className={linkClass}>
                What we rebuild
              </Link>
            )}
            {reimago ? (
              <Link to="/" hash="legacy" className={linkClass}>
                20-Year Legacy
              </Link>
            ) : null}
            {reimago ? (
              <a href={`mailto:${contact}`} className={linkClass}>
                Contact
              </a>
            ) : hasContact(brand) ? (
              <a href="/contact" className={linkClass} data-nav-contact>
                Contact
              </a>
            ) : null}
          </nav>
          )}
          <div className="flex items-center justify-end gap-2">
            {/* r74 (Bob: "get rid of Start Free and put the login there"): on an install that sells from its own
                control panel the header button is Sign in. Other looks keep Start Free. */}
            {reimago || pitch ? (
            <Link
              to="/"
              hash="start"
              data-start-free
              className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg border border-[#4f7dff]/80 px-4 text-sm font-medium text-white shadow-[0_0_0_1px_rgba(79,125,255,0.15),0_0_22px_-8px_rgba(79,125,255,0.9)] transition-colors hover:bg-white/5"
              style={reimago ? undefined : { borderColor: brand.color }}
            >
              Start Free
            </Link>
            ) : (
            <a
              href="/portal"
              data-start-free
              data-nav-signin
              className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg border border-[#4f7dff]/80 px-4 text-sm font-medium text-white shadow-[0_0_0_1px_rgba(79,125,255,0.15),0_0_22px_-8px_rgba(79,125,255,0.9)] transition-colors hover:bg-white/5"
              style={{ borderColor: brand.color }}
            >
              Sign in
            </a>
            )}
          </div>
        </div>
        {housePitch ? (
          // On a phone the line does not fit beside the name: it is a thin strip under the header instead.
          <a href="/business" className="block bg-[#141414] px-4 py-2 text-center text-sm font-semibold text-[var(--page,#ffc400)] md:hidden" data-house-pitch-strip>
            {housePitch[0]}
          </a>
        ) : null}
        {night ? null : <div className="h-px bg-white/10" />}
      </header>
      {children}
      {reimago ? (
      <footer className="border-t-4 border-accent bg-bg">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
          <div className="space-y-4">
            <p className="inline-flex items-center gap-2.5 text-xl font-semibold tracking-tight text-fg">
              <HouseMark className="size-9" />
              Reimago
            </p>
            <p className="max-w-sm text-sm text-muted">
              Reimago is for brands, agencies, and anyone ready to rebuild. Twenty years in Oklahoma City. Now we
              reimagine the site in front of you.
            </p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-eyebrow text-faint">Legal notices</p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link to="/terms" className="text-muted hover:text-fg">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="text-muted hover:text-fg">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/operator-terms" className="text-muted hover:text-fg">
                  Operator Terms
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-eyebrow text-faint">We want to hear from you</p>
            <ul className="mt-3 space-y-2 text-sm text-muted">
              <li>
                <a href="mailto:sales@reimago.ai" className="hover:text-fg">
                  sales@reimago.ai
                </a>
              </li>
              <li>
                <a href="tel:+14057535300" className="hover:text-fg">
                  (405) 753-5300
                </a>
              </li>
              <li>Help: (405) 753-5300 x102</li>
              <li className="max-w-64 leading-snug">
                14000 Quail Springs Parkway, Suite 3600, Oklahoma City, OK 73134 U.S.A.
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-border">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-xs text-faint sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>© 2006–2026 Reimago, Inc. All rights reserved.</p>
            <p>REIMAGO, Inc., a subsidiary of Catalog.com, Inc.</p>
            <p data-build-stamp className="font-mono text-[10px] text-faint">Build {typeof __BUILD_STAMP__ === "string" ? __BUILD_STAMP__ : "dev"}</p>
          </div>
        </div>
      </footer>
      ) : pitch ? <OnesiteFooter /> : <ResellerFooter />}
    </div>
  );
}

/** Round 18: a reseller site's footer — its own name, contact and legal name only (no house story, phone or address). */
function ResellerFooter() {
  const brand = useBrand();
  const year = new Date().getFullYear();
  return (
    <footer className="border-t-4 border-accent bg-bg" data-reseller-footer>
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <p className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight text-fg">
            {isPitchLook(brand) && !brand.logoUrl ? (
              <OnesiteLogo className="h-9 w-auto" />
            ) : (
              <>
                <BrandMark />
                {brand.name}
              </>
            )}
          </p>
          {brand.tagline ? <p className="max-w-sm text-sm text-muted">{brand.tagline}</p> : null}
          {/* r74: the two links that used to sit in the header, when the header carries the install's own line. */}
          {brand.copy?.pitch ? (
            <ul className="flex flex-wrap gap-x-5 gap-y-2 pt-2 text-sm" data-footer-site-links>
              <li><a href="/#how-it-works" className="text-muted hover:text-fg">How it works</a></li>
              <li><a href="/#rebuild" className="text-muted hover:text-fg">What we rebuild</a></li>
              <li><a href="/business" className="text-muted hover:text-fg">Get a business like this</a></li>
              <li><a href="/portal" className="text-muted hover:text-fg">Sign in</a></li>
            </ul>
          ) : null}
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-eyebrow text-faint">Legal notices</p>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <Link to="/terms" className="text-muted hover:text-fg">
                Terms of Service
              </Link>
            </li>
            <li>
              <Link to="/privacy" className="text-muted hover:text-fg">
                Privacy Policy
              </Link>
            </li>
          </ul>
        </div>
        <div>
          {brand.contactEmail ? (
            <>
              <p className="text-xs font-medium uppercase tracking-eyebrow text-faint">Contact</p>
              <ul className="mt-3 space-y-2 text-sm text-muted">
                <li>
                  <a href={`mailto:${brand.contactEmail}`} className="hover:text-fg">
                    {brand.contactEmail}
                  </a>
                </li>
                <li>
                  <a href="/contact" className="hover:text-fg">
                    Address and phone
                  </a>
                </li>
              </ul>
            </>
          ) : null}
        </div>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-xs text-faint sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            © {year} {brand.legalName || brand.name}. All rights reserved.
          </p>
          <p data-build-stamp className="font-mono text-[10px] text-faint">Build {typeof __BUILD_STAMP__ === "string" ? __BUILD_STAMP__ : "dev"}</p>
        </div>
      </div>
    </footer>
  );
}

/** r29: the ONEsite footer, with the link groups from the footer of onesite.com. Only on the "onesite" look. */
function FooterLink({ label, href }: { label: string; href: string }) {
  const cls = "text-muted hover:text-fg";
  return (
    <li>
      {href.startsWith("/") ? (
        <a href={href} className={cls}>
          {label}
        </a>
      ) : (
        <a href={href} className={cls} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      )}
    </li>
  );
}

function OnesiteFooter() {
  const brand = useBrand();
  const year = new Date().getFullYear();
  const heading = "text-xs font-medium uppercase tracking-eyebrow text-faint";
  return (
    <footer className="border-t-4 border-accent bg-bg" data-onesite-footer>
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div className="space-y-4">
          {brand.logoUrl ? <BrandMark /> : <OnesiteLogo className="h-9 w-auto" />}
          <p className="max-w-xs text-sm leading-relaxed text-muted">
            {brand.tagline || "ONEsite is for brands, agencies and anyone starting a web design business. Tell us what you need."}
          </p>
          {brand.contactEmail ? (
            <p className="text-sm">
              <a href={`mailto:${brand.contactEmail}`} className="font-medium text-fg hover:text-primary">
                {brand.contactEmail}
              </a>
            </p>
          ) : null}
        </div>
        <nav aria-label="Navigate">
          <p className={heading}>Navigate</p>
          <ul className="mt-3 space-y-2 text-sm">{FOOTER_LINKS.navigate.map((l) => <FooterLink key={l.label} {...l} />)}</ul>
        </nav>
        <nav aria-label="Resources">
          <p className={heading}>Resources</p>
          <ul className="mt-3 space-y-2 text-sm">{FOOTER_LINKS.resources.map((l) => <FooterLink key={l.label} {...l} />)}</ul>
        </nav>
        <nav aria-label="Social">
          <p className={heading}>We&apos;re social</p>
          <ul className="mt-3 space-y-2 text-sm">{FOOTER_LINKS.social.map((l) => <FooterLink key={l.label} {...l} />)}</ul>
        </nav>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-5 text-xs text-faint sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <p>
            © {year} {brand.legalName || brand.name}. All rights reserved.
          </p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">{FOOTER_LINKS.legal.map((l) => <FooterLink key={l.label} {...l} />)}</ul>
          <p data-build-stamp className="font-mono text-[10px] text-faint">Build {typeof __BUILD_STAMP__ === "string" ? __BUILD_STAMP__ : "dev"}</p>
        </div>
      </div>
    </footer>
  );
}
