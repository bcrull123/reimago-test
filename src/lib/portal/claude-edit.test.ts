import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { oldPageText, restylePrompt, acceptNewPage, applyEdits, editPrompt, historyNote, insteadRequest, mainOf, newMainPrompt, newPagePath, pageFromModel, planPrompt, planQuestion, reDepth, rewritePrompt, sharedParts, takeOutRequest, pageIndex, pageLabel, relHref, unsafeAddition, uploadName } from "./claude-edit.ts";

const page = `<!doctype html><html><head><title>Ann's Bakery</title></head><body><nav><a href="./">Home</a></nav><main><h1>Fresh bread daily</h1><p>Open 7 to 3.</p><img src="media/a.jpg" alt=""></main><footer>Ann's</footer></body></html>`;
const file = (path: string, html: string) => ({ path, type: "text/html", bytes: Buffer.from(html), sha256: "" });

describe("r74: the site builder's checks", () => {
  it("lists pages with the home page first and names them for people", () => {
    const idx = pageIndex([file("menu/index.html", page), file("index.html", page), { path: "media/a.jpg", type: "image/jpeg", bytes: Buffer.from("x"), sha256: "" }]);
    assert.deepEqual(idx.map((p) => p.path), ["index.html", "menu/index.html"]);
    assert.equal(idx[0]!.title, "Ann's Bakery");
    assert.equal(pageLabel("index.html"), "Home");
    assert.equal(pageLabel("lunch-menu/index.html"), "Lunch Menu");
    assert.equal(relHref("index.html", "media/uploads/a.jpg"), "media/uploads/a.jpg");
    assert.equal(relHref("menu/index.html", "media/uploads/a.jpg"), "../media/uploads/a.jpg");
    assert.equal(uploadName("My Photo (1).JPG", "jpg"), "my-photo-1.jpg");
  });
  it("applies an exact edit and reports one it cannot place", () => {
    const r = applyEdits(page, [{ find: "<h1>Fresh bread daily</h1>", replace: "<h1>Fresh bread and pies daily</h1>" }, { find: "<h1>Not there</h1>", replace: "x" }, { find: "Ann's", replace: "Anne's" }]);
    assert.equal(r.applied, 1);
    assert.match(r.html, /bread and pies/);
    assert.equal(r.failed.length, 2, "missing text, and text that appears twice");
    assert.doesNotMatch(r.html, /Anne's/);
  });
  it("refuses an edit that adds a script, a handler, a frame or a file from another site", () => {
    for (const bad of ['<h1>x</h1><script>alert(1)</script>', '<h1 onclick="x()">x</h1>', '<h1>x</h1><iframe src="https://e.com"></iframe>', '<h1>x</h1><img src="https://evil.example/p.gif">', '<a href="javascript:x()">x</a>']) {
      const r = applyEdits(page, [{ find: "<h1>Fresh bread daily</h1>", replace: bad }]);
      assert.equal(r.applied, 0, bad);
      assert.ok(r.refused, bad);
      assert.equal(r.html, page);
    }
    assert.equal(unsafeAddition(page, page.replace("media/a.jpg", "media/uploads/new.jpg")), undefined, "a local picture is fine");
    assert.equal(unsafeAddition(`<img src="https://cdn.example/a.jpg">`, `<img src="https://cdn.example/a.jpg"><p>hi</p>`), undefined, "what was already there may stay");
  });
  it("keeps a whole new page only when it is a complete, safe page", () => {
    assert.equal(acceptNewPage(page.replace("Fresh bread daily", "Our menu" + " lorem".repeat(80)), page).ok, true);
    assert.equal(acceptNewPage("<h1>hi</h1>", page).ok, false);
    assert.equal(acceptNewPage(page.replace("</main>", "<script>x</script>" + " lorem".repeat(80) + "</main>"), page).ok, false);
    assert.equal(newPagePath("Lunch Menu", ["index.html"]), "lunch-menu/index.html");
    assert.equal(newPagePath("Lunch Menu", ["lunch-menu/index.html"]), undefined);
    assert.equal(newPagePath("!!!", []), undefined);
    assert.equal(newPagePath("media", []), undefined);
  });
});

describe("r79: the builder remembers the last few requests", () => {
  it("says nothing when there is no history", () => {
    assert.equal(historyNote([]), "");
  });
  it("tells Claude what was asked and what became of it", () => {
    const note = historyNote([
      { asked: "Add a page called Fresh", outcome: "undone", said: "Added Fresh." },
      { asked: "Remove the link you just made", outcome: "failed", said: "" },
    ]);
    assert.match(note, /Add a page called Fresh/);
    assert.match(note, /owner undid it/);
    assert.match(note, /could not do it/);
    assert.ok(note.indexOf("Fresh") < note.indexOf("Remove the link"));
  });
  it("keeps only the last six, cut to length", () => {
    const turns = Array.from({ length: 9 }, (_, i) => ({ asked: `ask ${i} ${"x".repeat(400)}`, outcome: "published" as const, said: "" }));
    const note = historyNote(turns);
    assert.ok(!note.includes("ask 2 "));
    assert.ok(note.includes("ask 3 "));
    assert.ok(note.length < 6 * 400);
  });
  it("puts the history in front of the request in every prompt", () => {
    const h = historyNote([{ asked: "Make the header blue", outcome: "waiting", said: "Done." }]);
    const page = { path: "index.html", html: "<!doctype html><html><body>hi</body></html>" };
    for (const user of [planPrompt("undo that", [{ path: "index.html", title: "Home", chars: 40 }], [], [], h).user, editPrompt("undo that", page, [], undefined, h).user, rewritePrompt("undo that", page, [], h).user]) {
      assert.ok(user.indexOf("Make the header blue") >= 0 && user.indexOf("Make the header blue") < user.indexOf("undo that"));
    }
  });
});

describe("r80: questions about changes that depend on each other", () => {
  it("cleans the builder's question and its suggested answers", () => {
    assert.deepEqual(planQuestion({ ask: "  The Fresh page was added after that.\n Take it out too? ", options: ["Yes, both", "Yes, both", " Keep Fresh ", "", "c", "d", "e"] }), { ask: "The Fresh page was added after that. Take it out too?", options: ["Yes, both", "Keep Fresh", "c", "d"] });
    assert.equal(planQuestion(null), null);
    assert.equal(planQuestion({ ask: "ok?" }), null);
    assert.deepEqual(planQuestion({ ask: "Which page do you mean?" }), { ask: "Which page do you mean?", options: [] });
  });
  it("tells Claude when to ask, and that an answer is an answer", () => {
    const plan = planPrompt("x", [{ path: "index.html", title: "Home", chars: 40 }], []);
    assert.match(plan.system, /later changes were built on it/);
    assert.match(plan.system, /never ask twice/);
    assert.match(historyNote([{ asked: "Take out the Fresh page", outcome: "asked", said: "The menu link depends on it. Take that out too?" }]), /asked the owner a question/);
  });
  it("writes the history links' requests", () => {
    assert.match(takeOutRequest("Add a page called Fresh"), /^Take this earlier change back out.*"Add a page called Fresh".*ask me/);
    assert.match(insteadRequest("Add a page called Services", "Add a page called Catering"), /^Instead of this earlier change: "Add a page called Services", do this: Add a page called Catering\./);
  });
});

describe("r82: one change on every page", () => {
  it("rewrites a menu edit for a page one folder down, and back", () => {
    const home = '<a href="menus/">Menus</a><a href="./">Home</a><a href="index.html">Home</a><img src="media/logo.png"><a href="https://x.com/a">x</a><a href="#top">top</a><a href="/abs/">abs</a><a href="mailto:a@b.c">m</a>';
    const down = reDepth(home, "index.html", "our-team/index.html");
    assert.equal(down, '<a href="../menus/">Menus</a><a href="../">Home</a><a href="../index.html">Home</a><img src="../media/logo.png"><a href="https://x.com/a">x</a><a href="#top">top</a><a href="/abs/">abs</a><a href="mailto:a@b.c">m</a>');
    assert.equal(reDepth('<a href="../menus/">Menus</a><a href="../">Home</a><img src="../media/logo.png">', "our-team/index.html", "index.html"), '<a href="menus/">Menus</a><a href="./">Home</a><img src="media/logo.png">');
    assert.equal(reDepth(home, "index.html", "about.html"), home);
  });
  it("picks out the header and footer to show another page", () => {
    const parts = sharedParts("<html><body><header><nav><a href='./'>Home</a></nav></header><main>long story</main><footer>(c) Ann</footer></body></html>");
    assert.match(parts, /<header>/);
    assert.match(parts, /<footer>/);
    assert.ok(!parts.includes("long story"));
    assert.equal((parts.match(/<nav>/g) ?? []).length, 1);
    assert.equal(sharedParts("<p>no body tag</p>"), "");
    assert.equal(sharedParts("<html><body class='x'><div>top bar</div></body></html>").startsWith("<div>top bar</div>"), true);
  });
  it("tells the plan about pages that should match", () => {
    assert.match(planPrompt("x", [{ path: "index.html", title: "Home", chars: 40 }], []).system, /"every_page": true/);
  });
});

describe("r83: a new page is the model page with its main part swapped", () => {
  const home = `<!doctype html><html><head><title>Rocket Salsa</title><link rel="stylesheet" href="media/site.css"><style>.hero{background:url(media/bg.jpg)}</style></head><body><header><nav><a href="./" aria-current="page">Home</a><a href="contact/">Contact</a></nav></header><main class="wrap"><section class="hero"><h1>Salsa</h1></section></main><footer><a href="contact/">Contact</a></footer></body></html>`;
  it("builds the page one folder down, with addresses rewritten", () => {
    const page = pageFromModel({ path: "index.html", html: home }, "fresh/index.html", { main: '<section class="hero"><h1>Fresh</h1><p>We use the freshest ingredients</p></section>', title: "Fresh & good" })!;
    assert.match(page, /^<!doctype html>/);
    assert.match(page, /<title>Fresh &amp; good<\/title>/);
    assert.match(page, /href="\.\.\/media\/site\.css"/);
    assert.match(page, /url\(\.\.\/media\/bg\.jpg\)/);
    assert.match(page, /<a href="\.\.\/">Home<\/a><a href="\.\.\/contact\/">Contact<\/a>/);
    assert.match(page, /<main class="wrap">\n<section class="hero"><h1>Fresh<\/h1>/);
    assert.ok(!page.includes("<h1>Salsa</h1>") && !page.includes("aria-current"));
    assert.equal(acceptNewPage(page, home).ok, true);
  });
  it("keeps addresses when the model is already one folder down", () => {
    const sub = home.replace('href="media/site.css"', 'href="../media/site.css"');
    assert.match(pageFromModel({ path: "contact/index.html", html: sub }, "fresh/index.html", { main: "<p>x</p>", title: "" })!, /href="\.\.\/media\/site\.css"/);
  });
  it("says so when the model has no main part", () => {
    assert.equal(pageFromModel({ path: "index.html", html: "<!doctype html><html><body><div>x</div></body></html>" }, "a/index.html", { main: "<p>x</p>", title: "A" }), undefined);
    assert.equal(mainOf("<div>x</div>"), "");
    assert.equal(mainOf(home), '<section class="hero"><h1>Salsa</h1></section>');
  });
  it("asks Claude for the main part only", () => {
    const p = newMainPrompt("Add a page called Fresh", "Fresh", "fresh/index.html", { path: "index.html", main: mainOf(home) }, []);
    assert.match(p.system, /ONLY what goes inside its <main>/);
    assert.ok(!p.user.includes("site.css"));
  });
});

describe("r92: an old page is moved into the new design", () => {
  it("strips the old page's styling but keeps its words, links and pictures", () => {
    const text = oldPageText('<html><head><style>.a{color:red}</style><script>track()</script></head><body class="old"><div id="nav" style="float:left"><a href="about.html">About</a></div><h1 class="big">Our salsa</h1><img src="media/jar.jpg" alt="A jar"><!-- note --></body></html>');
    assert.ok(!/color:red|track\(\)|class=|style=|id=|note/.test(text));
    assert.match(text, /<a href="about\.html">About<\/a>/);
    assert.match(text, /<h1>Our salsa<\/h1>/);
    assert.match(text, /<img src="media\/jar\.jpg" alt="A jar">/);
  });
  it("asks for the main part only, with nothing dropped or invented and addresses unchanged", () => {
    const p = restylePrompt({ path: "about.html", html: "<h1>About</h1>" }, { path: "contact/index.html", main: '<section class="hero">x</section>' });
    assert.match(p.system, /nothing invented and nothing dropped/);
    assert.match(p.system, /exactly as it is in the old page/);
    assert.match(p.user, /about\.html/);
    assert.match(p.user, /class="hero"/);
  });
});
