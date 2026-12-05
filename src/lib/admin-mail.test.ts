import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addressOf, htmlToText, quoted, replySubject } from "./admin-mail.ts";

describe("r59: the control panel's Mail screen", () => {
  it("turns an HTML message into plain words, keeping links readable and dropping scripts", () => {
    const text = htmlToText('<style>p{}</style><p>Hello&nbsp;Bob,</p><div>Please <a href="https://x.com/a">confirm</a><br>Thanks &amp; bye</div><script>alert(1)</script>');
    assert.equal(text, "Hello Bob,\nPlease confirm (https://x.com/a)\nThanks & bye");
  });
  it("writes a reply's subject and quotes the original", () => {
    assert.equal(replySubject("Your new site"), "Re: Your new site");
    assert.equal(replySubject("RE: Your new site"), "RE: Your new site");
    assert.equal(replySubject(""), "Re: (no subject)");
    assert.equal(quoted("a@b.com", "4 Dec", "one\ntwo"), "\n\nOn 4 Dec, a@b.com wrote:\n> one\n> two");
  });
  it("reads an address out of a From line", () => {
    assert.equal(addressOf("Ann Lee <Ann@Example.com>"), "ann@example.com");
    assert.equal(addressOf("ann@example.com"), "ann@example.com");
    assert.equal(addressOf("not an address"), "");
    assert.equal(addressOf("a@b.com\r\nBcc: x@y.com"), "");
  });
});
