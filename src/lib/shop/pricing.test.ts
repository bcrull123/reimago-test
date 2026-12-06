import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { aiCharge, cardDigits, cleanPrices, DEFAULT_PRICES, dollars, endingSold, formatCard, formatExpiry, formatPhone, passwordMatch, sellEndings, orderMoney, orderProblems, paymentModeOf, sellPrice, TEST_CARD_DISPLAY, testCardOk } from "./pricing.ts";
import { orderMail } from "./order-mail.ts";
import { cleanZoneName, zoneChange } from "../registrar/register.ts";

describe("shop prices", () => {
  it("starts at Bob's numbers and keeps typed ones sane", () => {
    assert.deepEqual(DEFAULT_PRICES, { domainMarkup: 2, hostingYear: 99, aiMarkup: 3, freeTokens: 10, deposit: 20 });
    assert.deepEqual(cleanPrices({ domainMarkup: "2.5", hostingYear: 120, aiMarkup: "x" }), { domainMarkup: 2.5, hostingYear: 120, aiMarkup: 3, freeTokens: 10, deposit: 20 });
    assert.equal(cleanPrices({ domainMarkup: 0.5 }).domainMarkup, 1, "never below cost");
    assert.equal(cleanPrices({ hostingYear: -5 }).hostingYear, 0);
    assert.deepEqual(cleanPrices(null), DEFAULT_PRICES);
  });
  it("doubles a name and adds hosting", () => {
    assert.equal(sellPrice(8.225, 2), 16.45);
    assert.equal(sellPrice(0, 2), 0);
    assert.deepEqual(orderMoney(9.5, DEFAULT_PRICES), { domainCost: 9.5, domainPrice: 19, hostingPrice: 99, total: 118, hosting: true, gas: 20 });
    // r94: "Domain only" is the name alone; hosting includes the gas, it is not added on top.
    assert.deepEqual(orderMoney(9.5, DEFAULT_PRICES, false), { domainCost: 9.5, domainPrice: 19, hostingPrice: 0, total: 19, hosting: false, gas: 0 });
    assert.equal(dollars(118), "$118.00");
  });
  it("charges AI work at three times its estimated cost, rounded up to a cent", () => {
    assert.equal(aiCharge(100, 3), 0.3);
    assert.equal(aiCharge(1, 3), 0.01);
    assert.equal(aiCharge(0, 3), 0);
  });
  it("takes the test card by its fingerprint and nothing else", () => {
    const sha = (s: string) => createHash("sha256").update(s).digest("hex");
    assert.equal(testCardOk(sha(cardDigits(TEST_CARD_DISPLAY))), true);
    assert.equal(testCardOk(sha("4111111111111111")), false);
    assert.equal(testCardOk("1234567843218765"), false, "the number itself is not accepted");
    assert.equal(testCardOk(undefined), false);
    assert.equal(paymentModeOf("TEST"), "test");
    assert.equal(paymentModeOf(undefined), "off");
    assert.equal(paymentModeOf("live"), "off");
  });
  it("sells only the endings on the list", () => {
    assert.equal(endingSold("annsbakery.com", sellEndings(undefined)), true);
    assert.equal(endingSold("annsbakery.ai", sellEndings(undefined)), false);
    assert.equal(endingSold("a.b.com", sellEndings(undefined)), false);
    assert.deepEqual(sellEndings(".com, .AI"), ["com", "ai"]);
  });
  it("spaces a card number in fours, puts the slash in the date, and compares passwords as typed", () => {
    assert.equal(formatCard("1234567843218765"), "1234 5678 4321 8765");
    assert.equal(formatCard("1234 5"), "1234 5");
    assert.equal(formatCard("12345678"), "1234 5678");
    assert.equal(formatCard("12ab34"), "1234");
    assert.equal(formatExpiry("1"), "1");
    assert.equal(formatExpiry("4"), "04");
    assert.equal(formatExpiry("12"), "12");
    assert.equal(formatExpiry("12/"), "12/");
    assert.equal(formatExpiry("122"), "12/2");
    assert.equal(formatExpiry("1228"), "12/28");
    assert.equal(formatExpiry("12/289"), "12/28");
    assert.equal(formatPhone("4"), "+1 4");
    assert.equal(formatPhone("4055550123"), "+1 405 555 0123");
    assert.equal(formatPhone("14055550123"), "+1 405 555 0123");
    assert.equal(formatPhone("+1 405 555 01"), "+1 405 555 01");
    assert.equal(formatPhone("(405) 555-0123 x9"), "+1 405 555 0123");
    assert.equal(formatPhone("1"), "+1");
    assert.equal(formatPhone(""), "");
    assert.equal(formatPhone("+44 20 7946 0958", "GB"), "+44 20 7946 0958");
    assert.equal(passwordMatch("abc", ""), "");
    assert.equal(passwordMatch("abcdefghij", "abcdefghij"), "match");
    assert.equal(passwordMatch("abcdefghij", "abcdefghi"), "differ");
  });
  it("lists what an order still needs", () => {
    const ok = { domain: "a.com", lookId: "0123456789abcdef", password: "longenough1", confirm: "longenough1", agree: true };
    assert.deepEqual(orderProblems(ok), []);
    assert.equal(orderProblems({ ...ok, confirm: "other" }).length, 1);
    assert.equal(orderProblems({ ...ok, password: "short", confirm: "short", agree: false, lookId: "x", domain: "" }).length, 4);
    assert.deepEqual(orderProblems({ ...ok, lookId: "" }), [], "no look is a build-later order");
  });
  it("writes the confirmation with the right numbers and links", () => {
    const mail = orderMail({ brandName: "bob.me", firstName: "Ann", domain: "annsbakery.com", money: orderMoney(9.5, DEFAULT_PRICES), portalUrl: "https://bob.me/portal", email: "ann@example.com", practice: true });
    assert.match(mail.subject, /annsbakery\.com is yours/);
    assert.match(mail.text, /Total: \$118\.00/);
    assert.match(mail.text, /https:\/\/bob\.me\/portal/);
    assert.match(mail.text, /practice order/);
    assert.match(mail.html, /https:\/\/annsbakery\.com\//);
    assert.doesNotMatch(mail.text, /9\.50/, "our cost is never shown");
  });
});

describe("pointing a name at the server", () => {
  const ip = "137.184.85.40";
  it("adds both records to the empty zone the registrar makes", () => {
    assert.equal(cleanZoneName("BobPractice-B.COM"), "bobpractice-b.com");
    assert.deepEqual(zoneChange("x.com", [{ name: "x.com", type: "NS", value: "ns1.openprovider.nl" }], ip), {
      name: "x.com",
      records: { add: [{ type: "A", name: "", value: ip, ttl: 900 }, { type: "A", name: "www", value: ip, ttl: 900 }] },
    });
  });
  it("does nothing when they are already right, and replaces a wrong one", () => {
    const right = [{ name: "x.com", type: "A", value: ip, ttl: 900 }, { name: "www.x.com", type: "A", value: ip, ttl: 900 }];
    assert.equal(zoneChange("x.com", right, ip), undefined);
    assert.deepEqual(zoneChange("x.com", [{ name: "x.com", type: "A", value: "1.2.3.4", ttl: 3600 }, right[1]!], ip), {
      name: "x.com",
      records: { add: [{ type: "A", name: "", value: ip, ttl: 900 }], remove: [{ type: "A", name: "", value: "1.2.3.4", ttl: 3600 }] },
    });
  });
});
