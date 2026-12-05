import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buyerProblems, cleanBuyer, customerBody, domainBody, priceLabel, privacyRefused, reasonText, splitPhone, splitStreet, zoneBody } from "./register.ts";

const bob = cleanBuyer({ firstName: "Robert", lastName: "Crull", company: "bob.me", street: "123 N Main St Apt 4", city: "Edmond", state: "ok", zip: "73034", country: "us", phone: "(405) 555-0142", email: "Buyer@Example.com" });

describe("r68: registering a domain in the buyer's name", () => {
  it("splits a street line and a phone number the way the registrar wants them", () => {
    assert.deepEqual(splitStreet("123 N Main St Apt 4"), { number: "123", street: "N Main St Apt 4" });
    assert.deepEqual(splitStreet("Hoofdstraat 12"), { number: "12", street: "Hoofdstraat" });
    assert.equal(splitStreet("Main Street"), undefined);
    assert.deepEqual(splitPhone("(405) 555-0142"), { country_code: "+1", area_code: "405", subscriber_number: "5550142" });
    assert.deepEqual(splitPhone("+1 405 555 0142", "US"), { country_code: "+1", area_code: "405", subscriber_number: "5550142" });
    assert.equal(splitPhone("555-0142"), undefined);
    assert.deepEqual(splitPhone("+31 20 123 4567", "NL"), { country_code: "+31", area_code: "201", subscriber_number: "234567" });
  });
  it("says in plain words what is missing, and nothing when it is complete", () => {
    assert.deepEqual(buyerProblems(bob), []);
    const bad = buyerProblems(cleanBuyer({ firstName: "A", street: "Main Street", country: "US", phone: "123", email: "nope" }));
    assert.equal(bad.length, 7);
    assert.match(bad.join(" "), /house number/);
  });
  it("builds the customer, the domain and the DNS zone requests", () => {
    assert.deepEqual(customerBody(bob), {
      name: { first_name: "Robert", last_name: "Crull", initials: "RC" },
      company_name: "bob.me",
      address: { street: "N Main St Apt 4", number: "123", zipcode: "73034", city: "Edmond", state: "OK", country: "US" },
      phone: { country_code: "+1", area_code: "405", subscriber_number: "5550142" },
      email: "buyer@example.com",
    });
    assert.deepEqual(domainBody("GirlyNurses.com", "RC123456-US", { privacy: true }), {
      domain: { name: "girlynurses", extension: "com" },
      period: 1,
      owner_handle: "RC123456-US",
      admin_handle: "RC123456-US",
      tech_handle: "RC123456-US",
      billing_handle: "RC123456-US",
      ns_group: "dns-openprovider",
      autorenew: "default",
      is_private_whois_enabled: true,
    });
    assert.equal(domainBody("not a domain", "RC123456-US", { privacy: true }), undefined);
    assert.equal(domainBody("x.com", "bad handle", { privacy: true }), undefined);
    assert.deepEqual(zoneBody("girlynurses.com", "137.184.85.40"), {
      domain: { name: "girlynurses", extension: "com" },
      type: "master",
      records: [
        { type: "A", name: "", value: "137.184.85.40", ttl: 900 },
        { type: "A", name: "www", value: "137.184.85.40", ttl: 900 },
      ],
    });
    assert.equal(zoneBody("girlynurses.com", "not-an-ip"), undefined);
  });
  it("prints a price", () => {
    assert.equal(priceLabel(9.77, "USD"), "$9.77");
    assert.equal(priceLabel(8.5, "EUR"), "€8.50");
    assert.equal(priceLabel(undefined, "USD"), "price not known");
  });
  it("reads the registrar's reason and spots a privacy-only refusal", () => {
    assert.equal(
      reasonText("An error has occurred; for more details, please refer to the registry message below. For more information please check https://openprovider.help/books/quick-start/page/x", "Could not get Openprovider customer or it is empty: WF903118-NL"),
      "An error has occurred; for more details, please refer to the registry message below. Could not get Openprovider customer or it is empty: WF903118-NL",
    );
    assert.equal(reasonText(undefined, { a: 1 }), "no reason given");
    assert.equal(privacyRefused(19010, "Wpp contract is not signed"), true);
    assert.equal(privacyRefused(399, "Could not get Openprovider customer or it is empty: WF903118-NL"), true);
    assert.equal(privacyRefused(311, "Domain is not free"), false);
  });
});
