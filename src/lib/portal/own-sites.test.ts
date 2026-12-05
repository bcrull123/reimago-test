import test from "node:test";
import assert from "node:assert/strict";
import { cleanFtp, cleanSiteDomain, privateAddress } from "./own-sites.ts";

test("r78: a site's name and its server details are tidied and checked", () => {
  assert.equal(cleanSiteDomain("https://www.RocketSalsa.com/menu"), "rocketsalsa.com");
  assert.equal(cleanSiteDomain("localhost"), "");
  assert.equal(cleanSiteDomain("not a domain"), "");
  const ok = cleanFtp({ host: "sftp://Files.Example.com:22/", port: "2222", username: " bob ", password: "pw", web_root: "public_html/" });
  assert.deepEqual(ok, { ok: true, data: { host: "files.example.com", port: 2222, username: "bob", password: "pw", web_root: "/public_html" } });
  assert.equal(cleanFtp({ host: "localhost", username: "a", password: "b" }).ok, false);
  assert.equal(cleanFtp({ host: "files.example.com", username: "", password: "b" }).ok, false);
  assert.equal(cleanFtp({ host: "files.example.com", username: "a", password: "" }).ok, false);
  assert.equal(cleanFtp({ host: "files.example.com", username: "a", password: "b", web_root: "/../etc" }).ok, false);
  assert.equal(cleanFtp({ host: "files.example.com", username: "a", password: "b", port: 99999 }).ok, false);
});

test("r78: addresses that are not on the public internet are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "224.0.0.1", "999.1.1.1", "nonsense"]) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ["137.184.85.40", "8.8.8.8", "172.32.0.1", "100.63.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(privateAddress(ip), false, ip);
});

test("r90: with a password already saved, the box may be left empty and the saved one is kept", () => {
  const body = { host: "sftp.webhero.com", port: 22, username: "rocket", password: "", web_root: "/public_html" };
  assert.equal(cleanFtp(body).ok, false, "a first save still needs the password");
  const kept = cleanFtp(body, true);
  assert.equal(kept.ok && kept.keep, true);
  const typed = cleanFtp({ ...body, password: "a-new-one" }, true);
  assert.equal(typed.ok && typed.keep === true, false, "a typed password replaces the saved one");
});
