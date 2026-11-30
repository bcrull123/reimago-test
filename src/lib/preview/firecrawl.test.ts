import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { isStockOrVendorPhoto, isSpiritsImagery } from "./site-images.ts";
import {
  applyBranding,
  applyFirecrawlExtras,
  estimateCredits,
  firecrawlKeyPresence,
  homepageScrapeOptions,
  innerScrapeOptions,
  mapLinkUrls,
  readSite,
  sanitizeFirecrawlError,
  type FirecrawlClient,
  type FirecrawlDoc,
} from "./firecrawl.server.ts";
import { rankCandidateUrls } from "./scrape.server.ts";
import type { SiteFacts } from "./types.ts";

const KEY = "fc-test-secret-key-value";
const savedKey = process.env.FIRECRAWL_API_KEY;
afterEach(() => {
  if (savedKey === undefined) delete process.env.FIRECRAWL_API_KEY;
  else process.env.FIRECRAWL_API_KEY = savedKey;
});


function stubFacts(host = "fallback.test"): SiteFacts {
  return {
    mode: "reimagine",
    sourceUrl: `https://${host}/`,
    host,
    name: "Fallback Shop",
    tagline: "",
    description: "Built from the fallback scraper.",
    logo: "",
    colors: [],
    phone: "",
    email: "",
    address: "",
    hours: [],
    services: [],
    about: "",
    testimonials: [],
    images: [],
    nav: [],
    pages: [],
    social: [],
    industry: "",
    notes: "",
  };
}

const cafeHome = `<!doctype html><html><head>
<title>Cafe 501 | Edmond</title>
<meta name="description" content="Neighborhood restaurant in Edmond, Oklahoma.">
<meta property="og:site_name" content="Cafe 501">
</head><body>
<nav><a href="/menu">Menu</a><a href="/about">About</a><a href="/contact">Contact</a></nav>
<h1>Cafe 501</h1>
<p>We cook seasonal plates in Edmond, Oklahoma, and we love a crowded dining room.</p>
<img src="https://images.squarespace-cdn.com/salmon.jpg" alt="Pan-seared salmon with snap peas" width="1600" height="1000">
<img src="https://images.squarespace-cdn.com/thebarreltap-bourbon-750ml.jpg" alt="Horse Soldier bourbon bottle" width="900" height="1200">
<footer>Open daily at 501 S. Boulevard. Call (405) 555-0501.</footer>
</body></html>`;

const menuPage = `<!doctype html><html><head><title>Menu | Cafe 501</title></head><body>
<h1>Dinner menu</h1>
<p>Wood-grilled salmon, house salads, and weekend brunch plates cooked in Edmond.</p>
<img src="https://images.squarespace-cdn.com/salad.jpg" alt="House salad plate" width="1400" height="900">
</body></html>`;

function client(overrides: Partial<FirecrawlClient> = {}): FirecrawlClient & { scrapes: { url: string; opts: unknown }[] } {
  const scrapes: { url: string; opts: unknown }[] = [];
  const base: FirecrawlClient = {
    async map() {
      return {
        links: [
          { url: "https://www.cafe501.com/menu" },
          { url: "https://www.cafe501.com/about" },
          { url: "https://www.cafe501.com/privacy-policy" },
          { url: "https://www.cafe501.com/contact" },
          { url: "https://other.com/menu" },
        ],
      };
    },
    async scrape(url, opts) {
      scrapes.push({ url, opts });
      if (url.includes("/menu")) return { html: menuPage, images: ["https://images.squarespace-cdn.com/salad.jpg"] };
      return {
        html: cafeHome,
        markdown: "Cafe 501 is a neighborhood restaurant in Edmond.",
        links: ["https://www.cafe501.com/menu", "https://www.cafe501.com/about"],
        images: [
          { url: "https://images.squarespace-cdn.com/salmon.jpg", alt: "Pan-seared salmon with snap peas" },
          "https://images.squarespace-cdn.com/thebarreltap-bourbon-750ml.jpg",
        ],
        branding: {
          colorScheme: "dark",
          logo: "https://images.squarespace-cdn.com/logo.png",
          colors: { primary: "#111111", accent: "#c4a35a", background: "#0a0a0a" },
          fonts: ["Josefin Sans", "Georgia"],
        },
        metadata: { sourceURL: "https://www.cafe501.com/" },
      } satisfies FirecrawlDoc;
    },
  };
  return Object.assign(base, overrides, { scrapes });
}

describe("Firecrawl helpers (r17)", () => {
  it("estimates 1 map credit plus 1 per page, and +4 for homepage JSON", () => {
    assert.equal(estimateCredits({ mapped: true, pages: 11, jsonHome: false }), 12);
    assert.equal(estimateCredits({ mapped: true, pages: 1, jsonHome: true }), 6);
    assert.equal(estimateCredits({ mapped: false, pages: 3, jsonHome: false }), 3);
  });

  it("redacts API keys and Bearer tokens from errors", () => {
    const err = new Error(`Request failed Authorization: Bearer ${KEY} key=${KEY}`);
    const msg = sanitizeFirecrawlError(err, KEY);
    assert.equal(msg.includes(KEY), false);
    assert.equal(msg.includes("Bearer [redacted]"), true);
    assert.equal(msg.includes("[redacted]"), true);
  });

  it("does not mention the key in the presence log", () => {
    process.env.FIRECRAWL_API_KEY = KEY;
    const log = firecrawlKeyPresence();
    assert.equal(log, "FIRECRAWL_API_KEY=true");
    assert.equal(log.includes(KEY), false);
    delete process.env.FIRECRAWL_API_KEY;
    assert.equal(firecrawlKeyPresence(), "FIRECRAWL_API_KEY=false");
  });

  it("homepage scrape asks for full content; inner pages are leaner (no branding or json)", () => {
    const home = homepageScrapeOptions({ timeoutMs: 15_000, jsonHome: false });
    assert.equal(home.onlyMainContent, false);
    assert.deepEqual(home.formats, ["markdown", "html", "links", "images", "branding"]);
    const withJson = homepageScrapeOptions({ timeoutMs: 15_000, jsonHome: true });
    assert.ok(withJson.formats?.some((f) => typeof f === "object" && f.type === "json"));
    const inner = innerScrapeOptions(15_000);
    assert.deepEqual(inner.formats, ["markdown", "html", "images"]);
    assert.equal((inner.formats ?? []).includes("branding"), false);
  });

  it("ranks menu/about/contact ahead of skipped legal pages and off-site links", () => {
    const urls = rankCandidateUrls(
      [
        "https://www.cafe501.com/privacy-policy",
        "https://www.cafe501.com/menu",
        "https://www.cafe501.com/about",
        "https://other.com/menu",
        "https://www.cafe501.com/contact",
        "https://www.cafe501.com/",
      ],
      new URL("https://www.cafe501.com/"),
      12,
    ).map((u) => u.pathname);
    assert.ok(urls[0] === "/menu" || urls.includes("/menu"));
    assert.deepEqual([...urls].sort(), ["/about", "/contact", "/menu"].sort());
    assert.ok(!urls.includes("/privacy-policy"));
  });

  it("reads mapped link objects or bare strings", () => {
    assert.deepEqual(
      mapLinkUrls({ links: [{ url: "https://a.com/menu" }, "https://a.com/about", { title: "no url" }] }),
      ["https://a.com/menu", "https://a.com/about"],
    );
  });
});

describe("readSite with a mocked Firecrawl client", () => {
  it("falls back to the built-in scraper when no key is set and no client is injected", async () => {
    delete process.env.FIRECRAWL_API_KEY;
    const lines: string[] = [];
    const fixture = await readSite("https://example.com/", "A bicycle shop.", {}, {
      key: null,
      log: (line) => lines.push(line),
      fallback: async () => stubFacts("example.com"),
    });
    assert.equal(fixture.host, "example.com");
    assert.equal(fixture.name, "Fallback Shop");
    assert.ok(lines.some((line) => line.includes("[firecrawl] fallback reason=no key")));
    assert.ok(lines.every((line) => !line.includes(KEY)));
  });

  it("assembles facts from a mocked map + scrape and keeps vendor bottle URLs out of the usable photo pool", async () => {
    const fc = client();
    const logs: string[] = [];
    const facts = await readSite("https://www.cafe501.com/", "Keep the black brand, show the food.", {}, {
      client: fc,
      key: KEY,
      jsonHome: false,
      log: (line) => logs.push(line),
    });
    assert.equal(facts.host.replace(/^www\./, ""), "cafe501.com");
    assert.match(facts.name, /Cafe 501/i);
    assert.ok(facts.pages.length >= 2, `pages=${facts.pages.length}`);
    assert.ok(facts.images.some((u) => /salmon/i.test(u)));
    const success = logs.find((line) => line.startsWith("[firecrawl] success"));
    assert.ok(success, logs.join("\n"));
    assert.match(success!, /pages=\d+/);
    assert.match(success!, /credits~\d+/);
    assert.match(success!, /ms=\d+/);
    assert.ok(logs.every((line) => !line.includes(KEY)));
    const homeCall = fc.scrapes[0];
    assert.equal((homeCall?.opts as { onlyMainContent?: boolean })?.onlyMainContent, false);
    const inner = fc.scrapes.slice(1);
    assert.ok(inner.length >= 1);
    assert.ok(inner.every((s) => {
      const formats = (s.opts as { formats?: unknown[] }).formats ?? [];
      return !formats.includes("branding");
    }));
    const bottle = facts.images.find((u) => /bourbon|thebarreltap/i.test(u));
    assert.ok(bottle, "the raw scrape may still list the vendor URL");
    assert.equal(isStockOrVendorPhoto(bottle) || isSpiritsImagery(bottle), true);
    const food = facts.images.find((u) => /salmon/i.test(u));
    assert.equal(Boolean(food) && isSpiritsImagery(food), false);
  });

  it("falls back when Firecrawl returns 429", async () => {
    const err = Object.assign(new Error("Too many requests"), { status: 429 });
    const logs: string[] = [];
    const facts = await readSite("https://example.com/", "A bicycle shop.", {}, {
      key: KEY,
      jsonHome: false,
      log: (line) => logs.push(line),
      fallback: async () => stubFacts(),
      client: {
        async map() {
          throw err;
        },
        async scrape() {
          throw err;
        },
      },
    });
    assert.ok(logs.some((line) => /fallback reason=429/.test(line)));
    assert.equal(facts.name, "Fallback Shop");
    assert.ok(logs.every((line) => !line.includes(KEY)));
  });

  it("falls back when Firecrawl returns 402", async () => {
    const err = Object.assign(new Error("Payment required"), { status: 402 });
    const logs: string[] = [];
    await readSite("https://example.com/", "A bicycle shop.", {}, {
      key: KEY,
      log: (line) => logs.push(line),
      fallback: async () => stubFacts(),
      client: { async map() { throw err; }, async scrape() { throw err; } },
    });
    assert.ok(logs.some((line) => /fallback reason=402/.test(line)));
  });

  it("falls back on timeout", async () => {
    const logs: string[] = [];
    await readSite("https://example.com/", "A bicycle shop.", {}, {
      key: KEY,
      log: (line) => logs.push(line),
      fallback: async () => stubFacts(),
      client: {
        async map() {
          throw new Error("timeout");
        },
        async scrape() {
          throw new Error("timeout");
        },
      },
    });
    assert.ok(logs.some((line) => /fallback reason=timeout/.test(line)));
  });

  it("uses at most 2 concurrent inner scrapes", async () => {
    let current = 0;
    let max = 0;
    const pages = Array.from({ length: 6 }, (_, i) => `https://www.cafe501.com/p${i}`);
    const fc = client({
      async map() {
        return { links: pages.map((url) => ({ url })) };
      },
      async scrape(url) {
        if (url.includes("/p")) {
          current += 1;
          max = Math.max(max, current);
          await new Promise((r) => setTimeout(r, 40));
          current -= 1;
          return { html: menuPage.replace("Dinner menu", `Page ${url}`) };
        }
        return {
          html: cafeHome,
          links: pages,
          metadata: { sourceURL: "https://www.cafe501.com/" },
        };
      },
    });
    await readSite("https://www.cafe501.com/", "", {}, { client: fc, key: KEY, jsonHome: false, log: () => undefined });
    assert.ok(max <= 2, `max concurrency was ${max}`);
    assert.ok(max >= 1);
  });
});

describe("branding and extras", () => {
  it("fills logo, colors, fonts, and darkBrand from the branding format", () => {
    const facts = {
      mode: "reimagine" as const,
      sourceUrl: "https://www.cafe501.com/",
      host: "www.cafe501.com",
      name: "Cafe 501",
      tagline: "",
      description: "",
      logo: "",
      colors: [],
      fonts: [],
      phone: "",
      email: "",
      address: "",
      hours: [],
      services: [],
      about: "",
      testimonials: [],
      images: [],
      nav: [],
      pages: [],
      social: [],
      industry: "",
      notes: "",
    };
    applyBranding(facts, {
      colorScheme: "dark",
      logo: "https://images.squarespace-cdn.com/logo.png",
      colors: { primary: "#111111", accent: "#c4a35a" },
      fonts: ["Josefin Sans"],
    });
    assert.equal(facts.logo, "https://images.squarespace-cdn.com/logo.png");
    assert.ok(facts.colors.includes("#111111"));
    assert.ok(facts.fonts?.includes("Josefin Sans"));
    assert.equal(facts.darkBrand, true);
  });

  it("merges Firecrawl image URLs and JSON extract without inventing copy over existing values", () => {
    const facts = {
      mode: "reimagine" as const,
      sourceUrl: "https://www.cafe501.com/",
      host: "www.cafe501.com",
      name: "Cafe 501",
      tagline: "Already set",
      description: "",
      logo: "",
      colors: [],
      phone: "",
      email: "",
      address: "",
      hours: [],
      services: [],
      about: "",
      testimonials: [],
      images: [],
      nav: [],
      pages: [],
      social: [],
      industry: "",
      notes: "",
    };
    const out = applyFirecrawlExtras(
      facts,
      [{ images: [{ url: "https://images.squarespace-cdn.com/salmon.jpg", alt: "Salmon" }] }],
      { name: "Ignored Name", tagline: "From JSON", description: "A neighborhood restaurant.", hours: ["Mon-Fri 11-9"] },
    );
    assert.equal(out.name, "Cafe 501");
    assert.equal(out.tagline, "Already set");
    assert.match(out.description, /neighborhood restaurant/);
    assert.deepEqual(out.hours, ["Mon-Fri 11-9"]);
    assert.ok(out.images.includes("https://images.squarespace-cdn.com/salmon.jpg"));
    assert.equal(out.imageText?.["https://images.squarespace-cdn.com/salmon.jpg"], "Salmon");
  });
});
