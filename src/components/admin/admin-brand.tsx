import { useBrand } from "@/components/brand-context";
import { BRAND } from "@/lib/brand";
import { isReimagoLook } from "@/lib/site-brand";

/** The name and color the control panel shows: Reimago's on the Reimago look, the site's own otherwise. */
export function useAdminBrand(): { name: string; color: string; theme?: "bold" } {
  const brand = useBrand();
  return isReimagoLook(brand) ? { name: BRAND.name, color: BRAND.color } : { name: brand.name || BRAND.name, color: brand.color || BRAND.color, theme: brand.theme };
}

export function AdminBrandName() {
  return <span data-admin-brand>{useAdminBrand().name}</span>;
}
