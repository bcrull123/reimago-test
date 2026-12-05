import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { BrandProvider } from "@/components/brand-context";
import { getSiteBrand } from "@/lib/site-brand.functions";
import { brandTabIcon, brandThemeColor, isPitchLook, isReimagoLook } from "@/lib/site-brand";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  // Round 18: the brand (house on the master; the site record on a reseller). Loaded once per visit.
  loader: () => getSiteBrand(),
  staleTime: Infinity,
  shouldReload: false,
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: !loaderData || isReimagoLook(loaderData) ? "Reimago" : isPitchLook(loaderData) ? `${loaderData.name}: start an AI web design business` : loaderData.name },
      {
        name: "description",
        content: !loaderData || isReimagoLook(loaderData)
          ? "Reimagine your website, business, customer service, and life. Enter your site — Reimago crawls it and designs a new draft."
          : isPitchLook(loaderData)
            ? "Run a real website through the AI builder, then offer it under your own brand. A storefront, the builder and hosting, with no coding."
            : "See your website reimagined. Enter your site and get fresh design looks in minutes.",
      },
      { name: "theme-color", content: loaderData ? brandThemeColor(loaderData) : "#ffffff" },
      // r61: an install with its own name says so when its address is shared (Grok's hosting adds its own tags).
      ...(loaderData && !isReimagoLook(loaderData) && !isPitchLook(loaderData)
        ? [
            { property: "og:site_name", content: loaderData.name },
            { property: "og:title", content: loaderData.tagline ? `${loaderData.name}: ${loaderData.tagline}` : loaderData.name },
            { property: "og:description", content: "Type in your website and see it redesigned. Free to try." },
            { property: "og:type", content: "website" },
            { name: "apple-mobile-web-app-title", content: loaderData.name },
            ...(loaderData.shareImageUrl
              ? [
                  { property: "og:image", content: loaderData.shareImageUrl },
                  { property: "og:image:width", content: "1200" },
                  { property: "og:image:height", content: "630" },
                  { name: "twitter:card", content: "summary_large_image" },
                ]
              : []),
          ]
        : []),
    ],
    links: [
      // r43: a plain-look site (an install or a storefront with its own name) gets a tab icon in its own color.
      { rel: "icon", type: "image/svg+xml", href: !loaderData || isReimagoLook(loaderData) ? "/favicon.svg" : isPitchLook(loaderData) ? "/onesite-icon.svg" : loaderData.iconUrl || brandTabIcon(loaderData) },
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Outfit:wght@400;500;600&display=swap",
      },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  const brand = Route.useLoaderData();
  return (
    <html lang="en" className="antialiased" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PreviewHostBridge />
        <AuthProvider>
          <BrandProvider brand={brand}>
            <Outlet />
          </BrandProvider>
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  );
}
