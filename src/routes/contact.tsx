import { createFileRoute } from "@tanstack/react-router";
import { LegalArticle } from "@/components/legal-article";
import { useBrand } from "@/components/brand-context";
import { isReimagoLook } from "@/lib/site-brand";

export const Route = createFileRoute("/contact")({
  component: ContactPage,
});

/** Reimago's own details, as they already appear in its footer. */
const REIMAGO = { email: "sales@reimago.ai", phone: "(405) 753-5300", address: "14000 Quail Springs Parkway, Suite 3600, Oklahoma City, OK 73134 U.S.A." };

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/**
 * The Contact page: address, phone and email. Each site shows its OWN details: the master's come from
 * HOUSE_CONTACT_* settings, a white-label site's from its record in admin → Sites (set by its owner).
 */
function ContactPage() {
  const brand = useBrand();
  const reimago = isReimagoLook(brand);
  const who = reimago ? "Reimago" : brand.name;
  const email = reimago ? REIMAGO.email : brand.contactEmail;
  const phone = reimago ? REIMAGO.phone : (brand.contactPhone ?? "");
  const address = reimago ? REIMAGO.address : (brand.contactAddress ?? "");
  const none = !email && !phone && !address;
  const label = "text-xs font-medium uppercase tracking-eyebrow text-faint";
  return (
    <LegalArticle kicker="Contact" title={`Contact ${who}`} lede="Questions about a site, an order or working with us? Here is how to reach us.">
      <dl className="grid gap-8 text-base sm:grid-cols-3" data-contact-details>
        {email ? (
          <div>
            <dt className={label}>Email</dt>
            <dd className="mt-2">
              <a className="font-medium underline underline-offset-4" href={`mailto:${email}`} data-contact-email>
                {email}
              </a>
            </dd>
          </div>
        ) : null}
        {phone ? (
          <div>
            <dt className={label}>Phone</dt>
            <dd className="mt-2">
              <a className="font-medium underline underline-offset-4" href={telHref(phone)} data-contact-phone>
                {phone}
              </a>
            </dd>
          </div>
        ) : null}
        {address ? (
          <div>
            <dt className={label}>Address</dt>
            <dd className="mt-2 leading-relaxed" data-contact-address>
              {address}
            </dd>
          </div>
        ) : null}
      </dl>
      {none ? <p data-contact-empty>Contact details for this site have not been added yet.</p> : null}
    </LegalArticle>
  );
}
