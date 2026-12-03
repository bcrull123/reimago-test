import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { fileSha256, credKeyFrom, encryptSecret } from "./crypto.ts";
import { createCustomer, parseCustomerInput, portalSql, saveVersion } from "./db.server.ts";
import { memoryFs } from "./sftp.ts";
import { liveCheckUrls, publishVersion } from "./publish.server.ts";
import type { PortalFile } from "./types.ts";

const file = (path: string, text: string): PortalFile => {
  const bytes = Buffer.from(text);
  return { path, type: "text/html", bytes, sha256: fileSha256(bytes) };
};

async function seededCustomer() {
  await portalSql();
  const parsed = parseCustomerInput({
    name: "Rocket Salsa Test",
    email: `pub-${Date.now()}@example.com`,
    live_domain: "",
    host: "127.0.0.1",
    port: 22,
    username: "siteuser",
    web_root: "/public_html",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(parsed.error);
  const cipher = encryptSecret("test-only-password", credKeyFrom(process.env.SITE_CRED_KEY)!);
  return createCustomer(parsed.data, cipher);
}

test("publish backs up files that will be replaced, then uploads only changed files, and never deletes or touches protected paths", async () => {
  const customer = await seededCustomer();
  const fs = memoryFs({
    "/public_html/index.html": "LIVE-OLD",
    "/public_html/.htaccess": "REWRITE",
    "/public_html/cgi-bin/form": "CGI",
    "/public_html/keep.html": "KEEP",
  });
  const v1 = await saveVersion(customer.id, "published", "already live", [file("index.html", "LIVE-OLD"), file("keep.html", "KEEP")]);
  void v1;
  const v2 = await saveVersion(customer.id, "preview", "new homepage", [file("index.html", "LIVE-NEW"), file("salsa/index.html", "SALSA"), file(".htaccess", "EVIL")]);
  const result = await publishVersion({ customerId: customer.id, versionId: v2.id, fs });
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error(result.error);
  assert.ok(result.uploaded.includes("index.html"));
  assert.ok(result.uploaded.includes("salsa/index.html"));
  assert.equal(result.uploaded.includes(".htaccess"), false);
  assert.equal(fs.store.get("/public_html/index.html")?.toString(), "LIVE-NEW");
  assert.equal(fs.store.get("/public_html/salsa/index.html")?.toString(), "SALSA");
  assert.equal(fs.store.get("/public_html/.htaccess")?.toString(), "REWRITE");
  assert.equal(fs.store.get("/public_html/cgi-bin/form")?.toString(), "CGI");
  assert.equal(fs.store.get("/public_html/keep.html")?.toString(), "KEEP");
  const backup = [...fs.store.keys()].find((k) => k.includes(".reimago-backup/v") && k.endsWith("/index.html"));
  assert.ok(backup, "expected a numbered backup of the replaced index.html");
  assert.equal(fs.store.get(backup!)?.toString(), "LIVE-OLD");
});

function listen(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const tmp = createServer();
    tmp.listen(0, "127.0.0.1", () => {
      const addr = tmp.address();
      if (!addr || typeof addr === "string") return reject(new Error("no port"));
      const port = addr.port;
      tmp.close(() => resolve({ port, close: async () => {} }));
    });
  });
}

test("publish over a local fake SFTP server backs up first, then uploads", async (t) => {
  const ssh2 = await import("ssh2") as { Server?: typeof import("ssh2").Server; default?: { Server?: typeof import("ssh2").Server } };
  const Server = ssh2.default?.Server ?? ssh2.Server;
  if (!Server) {
    t.skip("ssh2.Server is not available");
    return;
  }
  const slot = await listen();
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  // Use memory-backed handlers through ssh2-sftp-client against an in-process server.
  const remote = memoryFs({ "/public_html/index.html": "REMOTE-OLD" });
  const handles = new Map<string, { path: string; data: Buffer; write: boolean; pos: number; dir?: string[] }>();
  let handleN = 0;

  const server = new Server({ hostKeys: [pem] }, (client) => {
    client.on("authentication", (ctx) => {
      if (ctx.method === "password" && ctx.username === "siteuser" && ctx.password === "test-only-password") ctx.accept();
      else ctx.reject();
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("sftp", (acceptSftp) => {
          const sftp = acceptSftp();
          const ok = () => sftp.status((sftp as unknown as { _ids?: number })._ids ?? 0, 0);
          void ok;
          sftp.on("REALPATH", (reqid: number, p: string) => {
            const n = p && p !== "." ? (p.startsWith("/") ? p : `/${p}`) : "/public_html";
            sftp.name(reqid, [{ filename: n, longname: n, attrs: {} }]);
          });
          sftp.on("STAT", (reqid: number, p: string) => {
            const n = p.replace(/\/+$/, "") || "/";
            const isFile = remote.store.has(n);
            const isDir = [...remote.store.keys()].some((k) => k.startsWith(n + "/")) || n === "/public_html" || n === "/";
            if (!isFile && !isDir) return sftp.status(reqid, 2); // NO_SUCH_FILE
            sftp.attrs(reqid, { mode: isFile ? 0o100644 : 0o040755, size: isFile ? remote.store.get(n)!.length : 0 });
          });
          sftp.on("LSTAT", (reqid: number, p: string) => sftp.emit("STAT", reqid, p));
          sftp.on("OPENDIR", (reqid: number, p: string) => {
            const id = Buffer.from(`d${handleN++}`);
            const prefix = (p.replace(/\/+$/, "") || "/") + "/";
            const names = new Set<string>();
            for (const key of remote.store.keys()) {
              if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split("/")[0]!);
            }
            handles.set(id.toString("hex"), { path: p, data: Buffer.alloc(0), write: false, pos: 0, dir: [...names] });
            sftp.handle(reqid, id);
          });
          sftp.on("READDIR", (reqid: number, handle: Buffer) => {
            const h = handles.get(handle.toString("hex"));
            if (!h?.dir) return sftp.status(reqid, 1);
            if (h.pos >= h.dir.length) return sftp.status(reqid, 1); // EOF
            const names = h.dir.slice(h.pos);
            h.pos = h.dir.length;
            sftp.name(reqid, names.map((name) => ({ filename: name, longname: name, attrs: {} })));
          });
          sftp.on("OPEN", (reqid: number, p: string, flags: number) => {
            const id = Buffer.from(`f${handleN++}`);
            const existing = remote.store.get(p.replace(/\/+$/, ""));
            const write = Boolean(flags & 0x0002) || Boolean(flags & 0x0008) || Boolean(flags & 0x0010);
            handles.set(id.toString("hex"), { path: p, data: write ? Buffer.alloc(0) : existing ?? Buffer.alloc(0), write, pos: 0 });
            sftp.handle(reqid, id);
          });
          sftp.on("READ", (reqid: number, handle: Buffer, offset: number, len: number) => {
            const h = handles.get(handle.toString("hex"));
            if (!h) return sftp.status(reqid, 1);
            if (offset >= h.data.length) return sftp.status(reqid, 1);
            sftp.data(reqid, h.data.subarray(offset, offset + len));
          });
          sftp.on("WRITE", (reqid: number, handle: Buffer, offset: number, data: Buffer) => {
            const h = handles.get(handle.toString("hex"));
            if (!h) return sftp.status(reqid, 1);
            const next = Buffer.alloc(Math.max(h.data.length, offset + data.length));
            h.data.copy(next, 0);
            data.copy(next, offset);
            h.data = next;
            sftp.status(reqid, 0);
          });
          sftp.on("CLOSE", (reqid: number, handle: Buffer) => {
            const key = handle.toString("hex");
            const h = handles.get(key);
            if (h?.write) remote.store.set(h.path.replace(/\/+$/, ""), h.data);
            handles.delete(key);
            sftp.status(reqid, 0);
          });
          sftp.on("MKDIR", (reqid: number, _p: string) => sftp.status(reqid, 0));
        });
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(slot.port, "127.0.0.1", () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const customer = await seededCustomer();
  // Point this customer at the fake server by publishing through connectSftp? We pass fs? 
  // This test talks to the real client against the fake server via connectSftp + publishVersion without injected fs.
  // Hosting details (host/port/password) are in the customer record. We need to update host/port.
  const { updateCustomer, getCustomer } = await import("./db.server.ts");
  const row = await getCustomer(customer.id);
  assert.ok(row);
  const parsed = parseCustomerInput({ ...row, password: "test-only-password", port: slot.port, host: "127.0.0.1", username: "siteuser", web_root: "/public_html" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(parsed.error);
  const cipher = encryptSecret("test-only-password", credKeyFrom(process.env.SITE_CRED_KEY)!);
  await updateCustomer(customer.id, parsed.data, cipher);

  const v = await saveVersion(customer.id, "preview", "via sftp", [file("index.html", "REMOTE-NEW")]);
  const { connectSftp } = await import("./sftp.ts");
  const live = await connectSftp({ host: "127.0.0.1", port: slot.port, username: "siteuser", password: "test-only-password", webRoot: "/public_html" });
  try {
    const result = await publishVersion({ customerId: customer.id, versionId: v.id, fs: live });
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error(result.error);
    assert.equal(remote.store.get("/public_html/index.html")?.toString(), "REMOTE-NEW");
    const backup = [...remote.store.keys()].find((k) => k.includes(".reimago-backup/") && k.endsWith("/index.html"));
    assert.ok(backup);
    assert.equal(remote.store.get(backup!)?.toString(), "REMOTE-OLD");
  } finally {
    await live.end?.();
  }
});


test("liveCheckUrls covers the homepage, a new products page, and media (never /img/)", () => {
  const urls = liveCheckUrls("rocketsalsa.com", ["index.html", "products/index.html", "about/index.html", "media/rocketsalsa-jar.jpg"]);
  assert.deepEqual(urls, [
    "https://rocketsalsa.com/",
    "https://rocketsalsa.com/products/",
    "https://rocketsalsa.com/about/",
    "https://rocketsalsa.com/media/rocketsalsa-jar.jpg",
  ]);
  assert.equal(urls.some((u) => u.includes("/img/")), false);
});

test("publish uploads a new products page and media file onto a mock host", async () => {
  const customer = await seededCustomer();
  const fs = memoryFs({
    "/public_html/index.html": "HOME",
  });
  await saveVersion(customer.id, "published", "live", [file("index.html", "HOME")]);
  const preview = await saveVersion(customer.id, "preview", "add products", [
    file("index.html", "HOME-NAV"),
    file("products/index.html", "PRODUCTS"),
    { path: "media/jar.jpg", type: "image/jpeg", bytes: Buffer.from("JPEG"), sha256: fileSha256(Buffer.from("JPEG")) },
  ]);
  const result = await publishVersion({ customerId: customer.id, versionId: preview.id, fs });
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error(result.error);
  assert.ok(result.uploaded.includes("products/index.html"));
  assert.ok(result.uploaded.includes("media/jar.jpg"));
  assert.equal(fs.store.get("/public_html/products/index.html")?.toString(), "PRODUCTS");
  assert.equal(fs.store.get("/public_html/media/jar.jpg")?.toString(), "JPEG");
});
