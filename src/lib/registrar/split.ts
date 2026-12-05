/** "bright-kettle.co.uk" -> { name: "bright-kettle", extension: "co.uk" }. Undefined when it is not a domain. */
export function splitForOpenprovider(domain: string): { name: string; extension: string; domain: string } | undefined {
  const clean = domain.trim().toLowerCase();
  const dot = clean.indexOf(".");
  if (dot < 1 || dot === clean.length - 1) return undefined;
  const name = clean.slice(0, dot);
  const extension = clean.slice(dot + 1);
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) || !/^[a-z0-9]+(\.[a-z0-9]+)*$/.test(extension)) return undefined;
  return { name, extension, domain: clean };
}

