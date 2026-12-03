/**
 * The food or drink a business actually makes or sells, read from its name and
 * description. Used so a request like "make it yummy" searches for that product
 * (salsa) instead of generic "appetizing food" (which often comes back as steak).
 */
export const FOOD_PRODUCTS: [RegExp, string][] = [
  [/\bsalsa\b/i, "salsa"],
  [/\bhot sauces?\b/i, "hot sauce"],
  [/\bbarbecue sauces?|\bbbq sauces?\b/i, "barbecue sauce"],
  [/\bketchup\b/i, "ketchup"],
  [/\bguacamole|\bguac\b/i, "guacamole"],
  [/\bhummus\b/i, "hummus"],
  [/\bqueso\b/i, "queso"],
  [/\bpico de gallo\b/i, "pico de gallo"],
  [/\bjam\b|\bjell(?:y|ies)\b/i, "jam"],
  [/\bpickles?\b/i, "pickles"],
  [/\bkombucha\b/i, "kombucha"],
  [/\bjerky\b/i, "jerky"],
  [/\btrail mix\b/i, "trail mix"],
  [/\btortilla chips?|\bcorn chips?\b/i, "tortilla chips"],
  [/\bchocolates?\b/i, "chocolate"],
  [/\bcookies?\b/i, "cookies"],
  [/\bbrownies?\b/i, "brownies"],
  [/\bcake\b|\bcupcakes?\b/i, "cake"],
  [/\bbread\b|\bbakery\b/i, "bread"],
  [/\bpizza\b/i, "pizza"],
  [/\bburgers?\b/i, "burgers"],
  [/\btacos?\b/i, "tacos"],
  [/\bsushi\b/i, "sushi"],
  [/\bbbq\b|\bbarbecue\b/i, "barbecue"],
  [/\bcoffee\b|\bespresso\b/i, "coffee"],
  [/\bbeer\b|\bbrewery\b/i, "beer"],
  [/\bwine\b|\bwinery\b/i, "wine"],
  [/\bice cream\b/i, "ice cream"],
  [/\bdonuts?\b|\bdoughnuts?\b/i, "donuts"],
];

export type ProductFacts = {
  name?: string;
  host?: string;
  tagline?: string;
  description?: string;
  about?: string;
  industry?: string;
  brief?: string;
  notes?: string;
  services?: string[];
};

/** The product this business is about, or undefined when we only know a generic trade. */
export function foodProduct(facts: ProductFacts): string | undefined {
  const corpus = [
    facts.name,
    (facts.host || "").replace(/\./g, " "),
    facts.tagline,
    facts.description,
    facts.about,
    facts.industry,
    facts.brief,
    facts.notes,
    ...(facts.services ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  if (!corpus.trim()) return undefined;
  const hit = FOOD_PRODUCTS.find(([re]) => re.test(corpus));
  return hit?.[1];
}

/**
 * Narrow a generic food-photo request ("appetizing food") to the business's
 * product so image search does not wander into unrelated dishes.
 */
export function specializeFoodScene(scene: string | undefined, facts: ProductFacts): string | undefined {
  if (!scene) return scene;
  const product = foodProduct(facts);
  if (!product) return scene;
  if (/^appetizing food$/i.test(scene.trim())) return `appetizing ${product}`;
  if (/\bfood\b/i.test(scene) && !new RegExp(`\\b${product}\\b`, "i").test(scene)) {
    return scene.replace(/\bfood\b/i, product);
  }
  if (!new RegExp(`\\b${product}\\b`, "i").test(scene) && /\b(?:appetizing|yummy|delicious|tasty|fresh)\b/i.test(scene)) {
    return `${scene.trim()} ${product}`;
  }
  return scene;
}
