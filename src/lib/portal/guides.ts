/**
 * Round 77 — the quick starts above the builder's message box (pure: wording and how answers become a request).
 *
 * Bob (5 Dec 2026): "above the message bar we need the most common things people do to their site like Add Page,
 * then Claude asks where would you like to put it… put them in small black boxes with rounded ends… One could
 * be Change Style and it asks questions like do you want to change the logo yes or no, change the site colors,
 * yes or no. Basically prompt them for information."
 *
 * Each quick start asks a few short questions, one at a time, then writes the request in plain words into the
 * message box, where the owner can read it, change it and send it. The list is the things small-business owners
 * most often change on a site: pages, wording, hours and contact details, photos, the look, sections, a
 * promotion or notice, and taking things off.
 */
export type Question = {
  id: string;
  ask: string;
  /** "choice": pick one; "yesno"; "text": type an answer. */
  kind: "choice" | "yesno" | "text";
  options?: string[];
  placeholder?: string;
  /** For a typed answer: common answers shown as shortcuts. Typing anything else is fine. */
  suggest?: string[];
  /** Asked only when an earlier answer was this (e.g. a follow-up after "Yes"). */
  when?: { id: string; is: string };
  optional?: boolean;
  /** This step is about a file: the owner is reminded to add it with + or by dropping it. */
  wantsFile?: boolean;
};
export type Guide = { id: string; label: string; questions: Question[] };
export type Answers = Record<string, string>;

export const GUIDES: Guide[] = [
  {
    id: "page",
    label: "Add a page",
    questions: [
      // r80 (Bob typed "catering" as the page's words after pressing Services: "like you had already determined the
      // menu item"): the name is typed. The common ones are only shortcuts.
      { id: "name", ask: "What should the new page be called? Type the name, or press one of these.", kind: "text", placeholder: "Type the page's name, for example: Catering", suggest: ["About", "Services", "Menu", "Gallery", "FAQ", "Contact"] },
      { id: "where", ask: "Where would you like the link to it?", kind: "choice", options: ["In the menu bar", "In the footer", "Both", "No link yet"] },
      { id: "says", ask: "What should the page say? A few lines is plenty. I will write it up to match your site.", kind: "text", placeholder: "For example: we cater office lunches and private parties, call us to plan a menu" },
    ],
  },
  {
    id: "words",
    label: "Change wording",
    questions: [
      { id: "page", ask: "Which page is it on?", kind: "text", placeholder: "For example: Home" },
      { id: "now", ask: "What does it say now? A few words is enough for me to find it.", kind: "text", placeholder: "For example: Open 7 to 3" },
      { id: "new", ask: "What should it say instead?", kind: "text", placeholder: "For example: Open 7 to 5, closed Mondays" },
    ],
  },
  {
    id: "contact",
    label: "Hours and contact",
    questions: [
      { id: "what", ask: "What has changed?", kind: "choice", options: ["Opening hours", "Phone number", "Address", "Email address"] },
      { id: "new", ask: "What is the new one? I will change it everywhere it appears.", kind: "text", placeholder: "Type it exactly as it should read" },
    ],
  },
  {
    id: "photo",
    label: "Add a photo",
    questions: [
      { id: "file", ask: "Add the photo first: press + or drop it on the box below. Done?", kind: "choice", options: ["It is added"], wantsFile: true },
      { id: "where", ask: "Where should it go?", kind: "choice", options: ["At the top of the home page", "In place of a photo that is there now", "In a new photo gallery", "Somewhere else"] },
      { id: "detail", ask: "Tell me which photo to replace, or where it should go.", kind: "text", placeholder: "For example: replace the photo of the patio on the About page", when: { id: "where", is: "In place of a photo that is there now" } },
      { id: "detail2", ask: "Where would you like it?", kind: "text", placeholder: "For example: on the Contact page next to the map", when: { id: "where", is: "Somewhere else" } },
    ],
  },
  {
    id: "style",
    label: "Change style",
    questions: [
      { id: "logo", ask: "Do you want to change the logo?", kind: "yesno" },
      { id: "logofile", ask: "Add your logo file: press + or drop it on the box below. Done?", kind: "choice", options: ["It is added"], when: { id: "logo", is: "Yes" }, wantsFile: true },
      { id: "colors", ask: "Do you want to change the site colors?", kind: "yesno" },
      { id: "colorwhat", ask: "What colors would you like?", kind: "text", placeholder: "For example: navy blue and gold, or: warmer and lighter", when: { id: "colors", is: "Yes" } },
      { id: "fonts", ask: "Do you want to change the lettering?", kind: "yesno" },
      { id: "fontwhat", ask: "What feel should the lettering have?", kind: "choice", options: ["Modern and clean", "Classic and elegant", "Friendly and rounded", "Bold and loud"], when: { id: "fonts", is: "Yes" } },
    ],
  },
  {
    id: "section",
    label: "Add a section",
    questions: [
      { id: "kind", ask: "What kind of section?", kind: "choice", options: ["Customer reviews", "Questions and answers", "A list of services", "Meet the team", "A photo gallery", "Something else"] },
      { id: "other", ask: "What is the section about?", kind: "text", placeholder: "For example: our daily specials", when: { id: "kind", is: "Something else" } },
      { id: "page", ask: "Which page should it go on?", kind: "text", placeholder: "For example: Home" },
      { id: "says", ask: "What should it say? Give me the real details: I will not make up reviews, names or prices.", kind: "text", placeholder: "Type what goes in it" },
    ],
  },
  {
    id: "notice",
    label: "Post a notice",
    questions: [
      { id: "says", ask: "What is the news? A sale, holiday hours, an event?", kind: "text", placeholder: "For example: Closed Dec 24 and 25. Gift cards 20% off this week." },
      { id: "where", ask: "Where should people see it?", kind: "choice", options: ["A band across the top of every page", "On the home page only"] },
    ],
  },
  {
    id: "remove",
    label: "Remove something",
    questions: [
      { id: "what", ask: "What should come off the site?", kind: "text", placeholder: "For example: the Our Team page, or the brunch section" },
      { id: "page", ask: "Which page is it on? Leave this empty if it is a whole page.", kind: "text", placeholder: "For example: Home", optional: true },
    ],
  },
];

const clean = (v: string | undefined) => String(v ?? "").replace(/\s+/g, " ").trim();

/** The questions that apply, in order, given the answers so far. */
export function questionsFor(guide: Guide, answers: Answers): Question[] {
  return guide.questions.filter((q) => !q.when || clean(answers[q.when.id]) === q.when.is);
}

/** The next question still to answer, or undefined when the guide is finished. */
export function nextQuestion(guide: Guide, answers: Answers): Question | undefined {
  return questionsFor(guide, answers).find((q) => !(q.id in answers));
}

/** The finished answers as one plain request for the builder. */
export function composeRequest(guideId: string, a: Answers): string {
  const v = (id: string) => clean(a[id]);
  switch (guideId) {
    case "page": {
      const name = v("name") === "Something else" ? v("other") : v("name");
      const where = v("where") === "No link yet" ? "Do not link to it from the menu bar or the footer yet." : `Add a link to it ${v("where").toLowerCase().replace(/^both$/, "in the menu bar and in the footer")}.`;
      return `Add a new page called ${name || "(name)"}. ${where} The page should say: ${v("says")}`;
    }
    case "words":
      return `On the ${v("page") || "Home"} page, where it says "${v("now")}", change it to: ${v("new")}`;
    case "contact":
      return `Our ${v("what").toLowerCase()} changed. The new one is: ${v("new")}. Change it everywhere it appears on the site.`;
    case "photo": {
      const where = v("where");
      if (where === "In place of a photo that is there now") return `Use the photo I added in place of an existing one: ${v("detail")}`;
      if (where === "Somewhere else") return `Add the photo I added to the site: ${v("detail2")}`;
      if (where === "In a new photo gallery") return "Add a photo gallery section to the home page and put the photo I added in it.";
      return "Put the photo I added at the top of the home page.";
    }
    case "style": {
      const parts: string[] = [];
      if (v("logo") === "Yes") parts.push("Replace the logo with the file I added, everywhere it appears.");
      if (v("colors") === "Yes") parts.push(`Change the site colors to: ${v("colorwhat")}. Keep the text easy to read.`);
      if (v("fonts") === "Yes") parts.push(`Change the lettering to feel ${v("fontwhat").toLowerCase()}.`);
      return parts.length ? `Change the style of the site. ${parts.join(" ")} Keep everything else as it is.` : "";
    }
    case "section": {
      const kind = v("kind") === "Something else" ? v("other") : v("kind").toLowerCase();
      return `Add a section for ${kind} to the ${v("page") || "Home"} page. Use only these details and do not make any up: ${v("says")}`;
    }
    case "notice":
      return `Add a notice that says: ${v("says")}. Put it ${v("where") === "On the home page only" ? "near the top of the home page only" : "in a band across the top of every page"}.`;
    case "remove":
      return v("page") ? `Remove this from the ${v("page")} page: ${v("what")}` : `Remove this from the site, and any links to it: ${v("what")}`;
    default:
      return "";
  }
}
