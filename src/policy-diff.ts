import type { Policy } from "./policy.ts";

type Node = Record<string, any>;

/** The same whatever the order: sorted keys, flattened and/or, no duplicates. */
function normalize(value: any): any {
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value !== "object" || value === null) return value;
  const out: Node = {};
  for (const key of Object.keys(value).sort()) out[key] = normalize(value[key]);
  if (out.op === "and" || out.op === "or") {
    const flat = out.args.flatMap((a: Node) => (a.op === out.op ? a.args : [a]));
    const unique = new Map<string, Node>(flat.map((a: Node) => [JSON.stringify(a), a]));
    if (unique.size === 1) return [...unique.values()][0];
    out.args = [...unique].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, a]) => a);
  }
  if (out.op === "in" && Array.isArray(out.right.lit)) {
    out.right = { lit: [...new Set(out.right.lit)].sort() };
  }
  return out;
}

export const sameCondition = (a: unknown, b: unknown): boolean =>
  JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

/** `x = "a"` and `x in ["a", "b"]` as a list of values. */
function values(c: Node): { of: string; list: unknown[] } | null {
  if ((c.op !== "eq" && c.op !== "in") || !c.left.var || c.right.lit === undefined) return null;
  return { of: c.left.var, list: c.op === "eq" ? [c.right.lit] : c.right.lit };
}

const signedIn = (c: Node) =>
  c.op === "not" && c.arg.op === "is_null" && c.arg.arg.var === "actor.id";
/** A comparison with these can only be true for someone who is signed in. */
const needsActor = (c: Node) =>
  c.left !== undefined &&
  [c.left.var, c.right.var].some((v) => v === "actor.id" || v === "actor.role");

/**
 * Does `a` always bring `b` with it? "true": when a is true, b is true, as for permit.
 * "possible": when a is not false, b is not false, as for forbid, where unknown also counts.
 * An answer of false only means that it is not proven, so the change goes to a person.
 */
function implies(a: Node, b: Node, mode: "true" | "possible"): boolean {
  if (JSON.stringify(a) === JSON.stringify(b)) return true;
  if (b.lit === true || a.lit === false) return true;
  if (a.op === "or") return a.args.every((x: Node) => implies(x, b, mode));
  if (b.op === "and") return b.args.every((y: Node) => implies(a, y, mode));
  if (a.op === "and" && a.args.some((x: Node) => implies(x, b, mode))) return true;
  if (b.op === "or" && b.args.some((y: Node) => implies(a, y, mode))) return true;
  if (mode === "true" && signedIn(b) && needsActor(a)) return true;
  const [va, vb] = [values(a), values(b)];
  return Boolean(va && vb && va.of === vb.of && va.list.every((v) => vb.list.includes(v)));
}

const covered = (list: Node[], by: Node[], mode: "true" | "possible") =>
  list.every((c) => implies(c, { op: "or", args: by }, mode));

export type PolicyChange = "same" | "narrower" | "wider" | "public";

/** Compares who a policy lets through. "wider" also means that it could not be proven narrower. */
export function comparePolicies(before: Policy, after: Policy): PolicyChange {
  const [old, now] = [normalize(before), normalize(after)];
  const notWider =
    covered(now.permit, old.permit, "true") && covered(old.forbid, now.forbid, "possible");
  const notNarrower =
    covered(old.permit, now.permit, "true") && covered(now.forbid, old.forbid, "possible");
  if (notWider) return notNarrower ? "same" : "narrower";
  const isPublic = (list: Node[]) => list.some((c) => c.lit === true);
  return isPublic(now.permit) && !isPublic(old.permit) ? "public" : "wider";
}
