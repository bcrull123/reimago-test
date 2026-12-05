import test from "node:test";
import assert from "node:assert/strict";
import { GUIDES, composeRequest, nextQuestion, questionsFor } from "./guides.ts";

const g = (id: string) => GUIDES.find((x) => x.id === id)!;

test("r77: quick starts ask one thing at a time and skip follow-ups that do not apply", () => {
  assert.deepEqual(GUIDES.map((x) => x.label), ["Add a page", "Change wording", "Hours and contact", "Add a photo", "Change style", "Add a section", "Post a notice", "Remove something"]);
  const style = g("style");
  assert.equal(nextQuestion(style, {})!.ask, "Do you want to change the logo?");
  assert.equal(nextQuestion(style, { logo: "No" })!.ask, "Do you want to change the site colors?");
  assert.equal(nextQuestion(style, { logo: "Yes" })!.id, "logofile");
  assert.equal(nextQuestion(style, { logo: "No", colors: "Yes" })!.id, "colorwhat");
  assert.equal(nextQuestion(style, { logo: "No", colors: "No", fonts: "No" }), undefined);
  // r80: the page's name is typed; the common names are only shortcuts.
  const name = nextQuestion(g("page"), {})!;
  assert.equal(name.kind, "text");
  assert.ok(name.suggest!.includes("Services"));
  assert.equal(questionsFor(g("page"), { name: "Catering" }).some((q) => q.id === "other"), false);
});

test("r77: the answers become one plain request", () => {
  assert.equal(
    composeRequest("page", { name: "Catering", where: "Both", says: "We cater office lunches." }),
    "Add a new page called Catering. Add a link to it in the menu bar and in the footer. The page should say: We cater office lunches.",
  );
  assert.match(composeRequest("page", { name: "FAQ", where: "No link yet", says: "x" }), /Do not link to it/);
  assert.equal(composeRequest("style", { logo: "No", colors: "Yes", colorwhat: "navy and gold", fonts: "No" }), "Change the style of the site. Change the site colors to: navy and gold. Keep the text easy to read. Keep everything else as it is.");
  assert.equal(composeRequest("style", { logo: "No", colors: "No", fonts: "No" }), "", "nothing to change is no request");
  assert.equal(composeRequest("contact", { what: "Phone number", new: "(405) 555-0123" }), "Our phone number changed. The new one is: (405) 555-0123. Change it everywhere it appears on the site.");
  assert.match(composeRequest("section", { kind: "Customer reviews", page: "", says: "Ann: great pies" }), /customer reviews to the Home page\. Use only these details and do not make any up/);
  assert.match(composeRequest("remove", { what: "the brunch section", page: "" }), /from the site, and any links to it/);
  assert.match(composeRequest("photo", { file: "It is added", where: "At the top of the home page" }), /top of the home page/);
});
