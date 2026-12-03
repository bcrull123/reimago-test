import { consentLabel, CONSENT_VERSION } from "@/lib/mailing-list";
import { useBrand } from "@/components/brand-context";
import { isReimagoLook } from "@/lib/site-brand";

/**
 * Optional, unchecked-by-default marketing consent under the email field.
 * The form works without ticking it. Service email about their own preview
 * is separate and is not controlled by this box.
 */
export function MarketingConsent({
  checked,
  onChange,
  id = "marketing-consent",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  id?: string;
}) {
  const brand = useBrand();
  const label = consentLabel(brand.name, !isReimagoLook(brand));
  return (
    <label className="mt-2 flex items-start gap-2.5 text-xs text-muted" data-marketing-consent data-consent-version={CONSENT_VERSION}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--brand)]"
        data-marketing-consent-box
      />
      <span>{label}</span>
    </label>
  );
}

export function useConsentLabel(): { text: string; version: string } {
  const brand = useBrand();
  return { text: consentLabel(brand.name, !isReimagoLook(brand)), version: CONSENT_VERSION };
}
