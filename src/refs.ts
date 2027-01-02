/**
 * What a map has under a name from the document, and nothing else. Every JavaScript object also
 * answers to constructor, toString and the like, and those are valid names in vard/1.
 */
export const own = <T>(map: Record<string, T> | undefined, name: string): T | undefined =>
  map !== undefined && Object.hasOwn(map, name) ? map[name] : undefined;

/** The name of something given as an object or as text. */
export function refName(ref: { name: string } | string, where: string): string {
  const name = typeof ref === "string" ? ref : ref?.name;
  if (typeof name === "string") return name;
  throw new Error(
    `${where} got ${ref === undefined ? "undefined" : "something without a name"}. Use the name as text if it is defined further down.`,
  );
}

/** What vard build can check of an object that was given where a name is enough. */
export interface Origin {
  readonly __kind: string;
  readonly name: string;
}
const origins = new WeakMap<object, Origin>();

/**
 * Remembers the object a field or a write got its name from. The document only holds the name, and
 * compile() uses this to say that the object is missing from defineService.
 */
export function remember<T extends object>(holder: T, ref: unknown): T {
  const from = typeof ref === "object" && ref !== null ? (origins.get(ref) ?? ref) : undefined;
  if (from && typeof (from as Origin).__kind === "string" && (from as Origin).__kind !== "field") {
    origins.set(holder, from as Origin);
  }
  return holder;
}
export const originOf = (holder: unknown): Origin | undefined =>
  typeof holder === "object" && holder !== null ? origins.get(holder) : undefined;

/** Held for as long as the program runs: a warning must not depend on what memory was freed. */
const defined = new Set<Origin>();

/**
 * Remembers everything that entity(), view(), command() and the others have made. Nothing uses a
 * view or a command, so one that is left out of defineService would be gone without a word.
 * vard build compares this with what is listed.
 */
export function noteDefined<T extends Origin>(definition: T): T {
  defined.add(definition);
  return definition;
}
/** True for what entity(), view(), command() and the others have made, and for nothing else. */
export const isDefined = (value: unknown): boolean => defined.has(value as Origin);
/** For what the language makes itself, such as the User that a service gets when it has none. */
export function forgetDefined(definition: Origin): void {
  defined.delete(definition);
}

/** Where each kind of definition is listed in defineService. */
export const LISTS = {
  entity: "entities",
  enum: "types",
  choice_set: "choice_sets",
  view: "views",
  command: "commands",
  event: "events",
  port: "ports",
} as const;
const MADE_BY = {
  entity: "entity",
  enum: "enumType",
  choice_set: "choiceSet",
  view: "view",
  command: "command",
  event: "event",
  port: "port",
} as const;

/**
 * A line for each list of defineService that lacks something that was defined while the spec was
 * loaded. These are warnings: a file may define more than it lists on purpose.
 */
export function notListed(service: unknown): string[] {
  const lines: string[] = [];
  for (const [kind, list] of Object.entries(LISTS)) {
    const items: unknown = (service as Record<string, unknown> | null)?.[list];
    const listed = new Set(
      (Array.isArray(items) ? items : []).map((item: Origin | undefined) => item?.name),
    );
    const names = new Set<string>();
    for (const found of defined) {
      if (found.__kind === kind && !listed.has(found.name)) names.add(found.name);
    }
    if (names.size === 0) continue;
    const made = `${MADE_BY[kind as keyof typeof MADE_BY]}(...)`;
    const what = [...names].map((name) => `"${name}"`).join(", ");
    lines.push(
      names.size === 1
        ? `${what} is made with ${made}, and is not in ${list} of defineService. It is not in the document.`
        : `${what} are made with ${made}, and are not in ${list} of defineService. They are not in the document.`,
    );
  }
  return lines;
}
