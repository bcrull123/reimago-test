import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { deliveryStatus, postFormcarry, postOwnerNotify, type LeadFields } from "./formcarry.server.ts";

let server: Server;
let base = "";
let seen: { method?: string; url?: string; accept?: string; type?: string; body: string }[] = [];
let answers: { status: number; body: unknown }[] = [];
let hang = false;

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, accept: req.headers.accept, type: req.headers["content-type"], body });
      if (hang) return;
      const next = answers.shift() ?? { status: 200, body: { code: 200, status: "success", title: "Thank You!", message: "We received your submission" } };
      res.writeHead(next.status, { "content-type": "application/json" });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
});
after(() => server.close());
beforeEach(() => {
  seen = [];
  answers = [];
  hang = false;
});

const fields: LeadFields = {
  email: "visitor@example.com",
  website: "cafe501.com",
  note: "Keep the black brand",
  mode: "reimagine",
  preview_url: "https://reimago-test.grok.me/made/0123456789abcdef/",
  chosen_look: "Your Site, Improved",
  _gotcha: "",
};

const noWait = { sleep: async () => undefined, timeoutMs: 400 };

describe("postFormcarry", () => {
  it("POSTs multipart fields with Accept: application/json and treats code 200 as stored", async () => {
    const result = await postFormcarry(fields, { endpoint: `${base}/s/test`, ...noWait });
    assert.deepEqual(result, { ok: true, status: 200, message: "We received your submission", attempts: 1 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.method, "POST");
    assert.match(seen[0]!.type ?? "", /^multipart\/form-data/);
    assert.equal(seen[0]!.accept, "application/json");
    assert.match(seen[0]!.body, /name="website"\r\n\r\ncafe501.com/);
    assert.match(seen[0]!.body, /name="chosen_look"/);
    assert.doesNotMatch(seen[0]!.body, /Authorization/i);
  });

  it("retries on 429 and 5xx, not on other 4xx, and does not wait in tests", async () => {
    answers = [
      { status: 429, body: { code: 429, message: "Wait 15 seconds before making another request" } },
      { status: 200, body: { code: 200, message: "We received your submission" } },
    ];
    let slept = 0;
    const ok = await postFormcarry(fields, { endpoint: `${base}/s/test`, timeoutMs: 400, sleep: async () => { slept += 1; } });
    assert.equal(ok.ok, true);
    assert.equal(ok.attempts, 2);
    assert.equal(slept, 1);
    assert.equal(seen.length, 2);
    answers = [{ status: 401, body: { code: 401, message: "Form is paused" } }];
    const paused = await postFormcarry(fields, { endpoint: `${base}/s/test`, ...noWait });
    assert.equal(paused.ok, false);
    assert.equal(paused.status, 401);
    assert.equal(paused.attempts, 1);
    assert.equal(paused.message, "Form is paused");
    answers = [
      { status: 500, body: { code: 500, message: "fault" } },
      { status: 503, body: { code: 503, message: "fault" } },
      { status: 503, body: { code: 503, message: "fault" } },
    ];
    const down = await postFormcarry(fields, { endpoint: `${base}/s/test`, ...noWait });
    assert.equal(down.ok, false);
    assert.equal(down.status, 503);
    assert.equal(down.attempts, 3);
  });

  it("treats HTTP 200 with a non-200 body code as failure", async () => {
    answers = [{ status: 200, body: { code: 403, message: "Form data can not be empty" } }];
    const result = await postFormcarry(fields, { endpoint: `${base}/s/test`, ...noWait });
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
  });

  it("never logs the visitor email or note", async () => {
    const lines: string[] = [];
    const orig = [console.info, console.warn, console.error, console.log];
    console.info = console.warn = console.error = console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    try {
      await postFormcarry(fields, { endpoint: `${base}/s/test`, ...noWait });
      answers = [{ status: 401, body: { code: 401, message: "Form is paused" } }];
      await postFormcarry(fields, { endpoint: `${base}/s/test`, ...noWait });
    } finally {
      [console.info, console.warn, console.error, console.log] = orig;
    }
    const text = lines.join("\n");
    assert.match(text, /\[formcarry\]/);
    assert.doesNotMatch(text, /visitor@example.com/);
    assert.doesNotMatch(text, /Keep the black brand/);
  });
});

describe("postOwnerNotify", () => {
  it("POSTs JSON to the FormSubmit ajax URL and records an activation request", async () => {
    answers = [{ status: 200, body: { success: "true", message: "Check your email to activate this form" } }];
    const result = await postOwnerNotify(fields, { endpoint: `${base}/ajax/owner`, email: "bob@reimago.ai", ...noWait });
    assert.equal(result.ok, true);
    assert.equal(result.needsActivation, true);
    assert.equal(deliveryStatus(result), "needs activation 200");
    assert.equal(seen[0]!.type, "application/json");
    const body = JSON.parse(seen[0]!.body) as Record<string, string>;
    assert.equal(body.website, "cafe501.com");
    assert.equal(body._captcha, "false");
    assert.match(body._subject, /cafe501.com/);
  });

  it("retries a 5xx and reports a failed delivery status", async () => {
    answers = [
      { status: 521, body: { message: "host is down" } },
      { status: 200, body: { success: "true", message: "sent" } },
    ];
    const result = await postOwnerNotify(fields, { endpoint: `${base}/ajax/owner`, ...noWait });
    assert.equal(result.ok, true);
    assert.equal(result.attempts, 2);
    assert.equal(deliveryStatus({ ok: false, status: 521, message: "host is down", attempts: 2 }), "failed 521");
  });
});
