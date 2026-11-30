import { createServerFn } from "@tanstack/react-start";
import type { SiteBrand } from "./site-brand.ts";

export const getSiteBrand = createServerFn({ method: "GET" }).handler(async (): Promise<SiteBrand> => {
  return (await import("./site-brand.server")).siteBrand();
});
