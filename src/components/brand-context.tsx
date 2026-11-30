import { createContext, useContext, type ReactNode } from "react";
import { HOUSE_BRAND, type SiteBrand } from "@/lib/site-brand";

const BrandContext = createContext<SiteBrand>(HOUSE_BRAND);

export function BrandProvider({ brand, children }: { brand: SiteBrand | undefined; children: ReactNode }) {
  return <BrandContext.Provider value={brand ?? HOUSE_BRAND}>{children}</BrandContext.Provider>;
}

export const useBrand = (): SiteBrand => useContext(BrandContext);
