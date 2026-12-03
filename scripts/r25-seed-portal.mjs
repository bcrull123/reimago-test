/**
 * Local-only seed for r25 portal screenshots. Requires PORTAL_TEST_STORE=pglite
 * and PORTAL_TEST_DIR (never on a published app). No real hosting credentials.
 */
import { mkdirSync } from "node:fs";

if (process.env.GROK_PROJECT_ID || process.env.VERCEL || process.env.DATABASE_URL) {
  console.error("Refusing to seed: this is not an isolated portal test store.");
  process.exit(2);
}
if (process.env.PORTAL_TEST_STORE !== "pglite" || !process.env.PORTAL_TEST_DIR) {
  console.error("Set PORTAL_TEST_STORE=pglite and PORTAL_TEST_DIR.");
  process.exit(2);
}
process.env.PORTAL_SESSION_SECRET ||= "test-portal-session-secret-ok";
process.env.SITE_CRED_KEY ||= "test-site-cred-key-32ok!!";

mkdirSync(process.env.PORTAL_TEST_DIR, { recursive: true });

const { portalSql, parseCustomerInput, createCustomer, listSites, saveVersion, createAccount, linkAccount } = await import("../src/lib/portal/db.server.ts");
const { hashPassword } = await import("../src/lib/admin-password.ts");
const { fileSha256 } = await import("../src/lib/portal/crypto.ts");

const file = (path, html) => {
  const bytes = Buffer.from(html);
  return { path, type: "text/html; charset=utf-8", bytes, sha256: fileSha256(bytes) };
};

const home = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home | Rocket Salsa</title>
<style>body{margin:0;font-family:Georgia,serif;background:#111;color:#fff}header{display:flex;justify-content:space-between;padding:1rem 2rem;background:#0b0b0b}nav a{color:#fff;margin:0 .6rem;text-decoration:none}.hero{min-height:70vh;padding:4rem 2rem}.eyebrow{letter-spacing:.2em;text-transform:uppercase;color:#d4a04a}h1{font-size:3rem;margin:.4rem 0}footer{padding:2rem;background:#1a1a1a}</style>
</head><body>
<header class="site-header"><div class="wrap bar">
  <a class="brand" href="./">Rocket Salsa</a>
  <nav class="site-nav" aria-label="Main"><a href="./" aria-current="page">Home</a><a href="about/">About</a><a href="salsa/">The Salsa</a><a href="contact/">Contact</a></nav>
  <details class="menu"><summary>Menu</summary><div class="menu-list"><a href="./">Home</a><a href="about/">About</a><a href="salsa/">The Salsa</a><a href="contact/">Contact</a></div></details>
</div></header>
<main id="main"><section class="hero"><span class="eyebrow">Edmond, Oklahoma</span><h1>Rocket Salsa: pure fire in every jar</h1><p>All-fresh jalapeños, tomatoes, onions, garlic, and cayenne.</p></section></main>
<footer class="site-footer"><div class="wrap"><h4>Pages</h4><ul><li><a href="./">Home</a></li><li><a href="about/">About</a></li><li><a href="salsa/">The Salsa</a></li><li><a href="contact/">Contact</a></li></ul></div></footer>
</body></html>`;

const about = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>About | Rocket Salsa</title>
<style>body{margin:0;font-family:Georgia,serif;background:#f6f1e8;color:#222}header{display:flex;justify-content:space-between;padding:1rem 2rem;background:#fff}nav a{color:#222;margin:0 .6rem;text-decoration:none}main{padding:3rem 2rem;min-height:50vh}</style>
</head><body>
<header class="site-header"><div class="wrap bar">
  <a class="brand" href="../">Rocket Salsa</a>
  <nav class="site-nav" aria-label="Main"><a href="../">Home</a><a href="../about/" aria-current="page">About</a><a href="../salsa/">The Salsa</a><a href="../contact/">Contact</a></nav>
  <details class="menu"><summary>Menu</summary><div class="menu-list"><a href="../">Home</a><a href="../about/">About</a><a href="../salsa/">The Salsa</a><a href="../contact/">Contact</a></div></details>
</div></header>
<main id="main"><h1>About</h1><p>Rocket Salsa is handmade in Edmond, Oklahoma.</p></main>
<footer class="site-footer"><div class="wrap"><h4>Pages</h4><ul><li><a href="../">Home</a></li><li><a href="../about/">About</a></li><li><a href="../salsa/">The Salsa</a></li><li><a href="../contact/">Contact</a></li></ul></div></footer>
</body></html>`;

await portalSql();
const email = process.env.PORTAL_SEED_EMAIL || "r25-bob@example.com";
const password = process.env.PORTAL_SEED_PASSWORD || "correct-horse-battery";
const parsed = parseCustomerInput({ name: "Rocket Salsa", email, live_domain: "rocketsalsa.example" });
if (!parsed.ok) throw new Error(parsed.error);
const customer = await createCustomer(parsed.data, "");
const sites = await listSites(customer.id);
const site = sites[0];
if (!site) throw new Error("no site");
await saveVersion(customer.id, "published", "Current live export (test fixture, not published to a real host).", [file("index.html", home), file("about/index.html", about)], undefined, site.id);
const account = await createAccount({ name: "Bob", email, passwordHash: await hashPassword(password) });
await linkAccount(account.id, customer.id);
console.log("seeded", { email, site: site.id, customer: customer.id });
