import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildLeadMail, buildOwnerNote, greetingPrompt, leadMailSubject, plainGreeting, usableGreeting } from "./lead-mail.ts";

const base = { brandName: "bob.me", tagline: "Your web guy.", mode: "reimagine" as const, subject: "cafe501.com", lookName: "Sauce Drip Party", previewUrl: "https://bob.me/made/abc123", pictureUrl: "https://bob.me/made/abc123/img/capture" };

describe("r48: the email a visitor gets for choosing a look", () => {
  it("carries the links in the fixed part, as text and as HTML", () => {
    const mail = buildLeadMail(base, plainGreeting(base));
    assert.equal(mail.subject, "Your new look for cafe501.com is ready");
    assert.ok(mail.text.startsWith("See your new site at:\nhttps://bob.me/made/abc123"), "the address is the first thing in the email");
    assert.ok(mail.html.includes(">bob.me/made/abc123</a>"), "and it is written out, not only behind a button");
    const inside = buildLeadMail({ ...base, pictureCid: "homepage" }, plainGreeting(base));
    assert.ok(inside.html.includes('<img src="cid:homepage"') && !inside.html.includes("img/capture"));
    assert.ok(mail.text.includes("https://bob.me/made/abc123/img/capture"));
    assert.ok(mail.text.includes("Just reply to this email"));
    assert.ok(mail.text.trimEnd().endsWith("bob.me\nYour web guy."));
    assert.ok(mail.html.includes('href="https://bob.me/made/abc123"'));
    assert.ok(mail.html.includes('<img src="https://bob.me/made/abc123/img/capture"'));
    assert.ok(!/reimago/i.test(mail.text + mail.html));
  });
  it("drops a link that is not plain https, and escapes what it prints", () => {
    const mail = buildLeadMail({ ...base, brandName: "A <b>& Co", previewUrl: 'javascript:alert(1)', pictureUrl: 'https://x.com/a"><script>' }, "Hello <there>\n\nSecond.");
    assert.ok(!mail.html.includes("javascript:") && !mail.html.includes("<script>") && !mail.html.includes("<img"));
    assert.ok(mail.html.includes("A &lt;b&gt;&amp; Co") && mail.html.includes("Hello &lt;there&gt;"));
    assert.ok(!mail.text.includes("See your new site"));
  });
  it("keeps an AI greeting only when it is plain and makes no promises", () => {
    const plain = plainGreeting(base);
    const good = "Thanks for giving us a look at cafe501.com. Sauce Drip Party puts your food first, which suits a kitchen like yours.";
    assert.equal(usableGreeting(good, plain), good);
    for (const bad of ["Too short.", `${good} See https://evil.example now.`, `${good} Only $99 per month.`, `${good} We guarantee more customers.`, `${good} Email me at a@b.co.`, `**${good}**`, `${good} <b>bold</b>`, "x".repeat(1200), `${good} You will earn more income.`]) {
      assert.equal(usableGreeting(bad, plain), plain, bad.slice(0, 40));
    }
  });
  it("asks the AI for the opening only, and forbids links, prices and promises", () => {
    const p = greetingPrompt(base);
    assert.ok(/Never include a link/.test(p.system) && /price/.test(p.system) && /promise/.test(p.system));
    assert.ok(p.user.includes("cafe501.com") && p.user.includes("Sauce Drip Party"));
    assert.equal(leadMailSubject({ brandName: "bob.me", subject: "" }), "Your new site from bob.me is ready");
  });
  it("gives the owner the lead without hidden fields", () => {
    const note = buildOwnerNote({ email: "a@b.co", website: "cafe501.com", chosen_look: "Sauce Drip Party", _gotcha: "", _subject: "x", note: "" }, "SiteSucker");
    assert.equal(note.subject, "SiteSucker: someone chose a look for cafe501.com");
    assert.ok(note.text.includes("email: a@b.co") && note.text.includes("chosen look: Sauce Drip Party"));
    assert.ok(!note.text.includes("gotcha") && !note.text.includes("subject:"));
  });
});
