/** The name of something given as an object or as text. */
export function refName(ref: { name: string } | string, where: string): string {
  const name = typeof ref === "string" ? ref : ref?.name;
  if (typeof name === "string") return name;
  throw new Error(
    `${where} got ${ref === undefined ? "undefined" : "something without a name"}. Use the name as text if it is defined further down.`,
  );
}
