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
