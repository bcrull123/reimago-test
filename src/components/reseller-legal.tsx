import { Clause, LegalArticle } from "@/components/legal-article";
import { useBrand } from "@/components/brand-context";

/**
 * Round 18 — the Terms / Privacy pages on a reseller site: short, plain and in the site's own name, with no
 * mention of the master's company. A starting point the owner can replace with their own legal text later.
 */
export function ResellerLegal({ kind }: { kind: "terms" | "privacy" }) {
  const brand = useBrand();
  const who = brand.legalName || brand.name;
  const contact = brand.contactEmail ? ` Questions: ${brand.contactEmail}.` : "";
  if (kind === "privacy") {
    return (
      <LegalArticle kicker="Legal notices" title="Privacy" lede={`How ${who} handles what you send on this site.${contact}`}>
        <Clause heading="What we collect">
          <p>The website address you enter, your email, your notes, and the design previews made for you. We read only public pages of the site you enter.</p>
        </Clause>
        <Clause heading="What we do with it">
          <p>We use it to make your previews and to contact you about them. We don't sell it. Previews are kept so the links we email you keep working.</p>
        </Clause>
        <Clause heading="Your choices">
          <p>Ask us to delete your information at any time{brand.contactEmail ? ` by writing to ${brand.contactEmail}` : ""}.</p>
        </Clause>
      </LegalArticle>
    );
  }
  return (
    <LegalArticle kicker="Legal notices" title="Terms of Service" lede={`These terms cover the free website previews on this site, provided by ${who}.${contact}`}>
      <Clause heading="Previews">
        <p>Previews are design drafts made automatically from your public website and your notes. They are for review only. Nothing on your live site is changed.</p>
      </Clause>
      <Clause heading="Your content">
        <p>Only enter a site you own or are allowed to use. Text and photos from your site stay yours.</p>
      </Clause>
      <Clause heading="No warranty">
        <p>Previews are provided as is. A finished website is a separate agreement.</p>
      </Clause>
    </LegalArticle>
  );
}
