import type { Policy } from "./policy.ts";
import { own } from "./refs.ts";

type Node = Record<string, any>;

/** The same whatever the order: sorted keys, flattened and/or, no duplicates, no "0 days later". */
function normalize(value: any): any {
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value !== "object" || value === null) return value;
  const keys = Object.keys(value).sort();
  const out: Node = Object.fromEntries(keys.map((key) => [key, normalize(value[key])]));
  if (out.var === "request.today" && out.days === 0) delete out.days;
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

/** `x = "a"` and `x in ["a", "b"]` as a list of values. `of` has the days of the variable too. */
function values(c: Node): { of: string; list: unknown[] } | null {
  if ((c.op !== "eq" && c.op !== "in") || !c.left.var || c.right.lit === undefined) return null;
  return { of: JSON.stringify(c.left), list: c.op === "eq" ? [c.right.lit] : c.right.lit };
}

const isToday = (operand: Node | undefined) => operand?.var === "request.today";
const FLIPPED: Record<string, string> = { eq: "eq", lt: "gt", lte: "gte", gt: "lt", gte: "lte" };
/**
 * A comparison with the day of the request, as the first and last day it is true for, counted from
 * that day. The other side is a date, so "before day 8" is "day 7 at the latest". Both sides of the
 * comparison are the same whatever the number is, so two of them with the same `of` are also
 * unknown for the same rows.
 */
function days(c: Node): { of: string; first: number; last: number } | null {
  if (!Object.hasOwn(FLIPPED, c.op)) return null;
  const right = isToday(c.right);
  if (!right && !isToday(c.left)) return null;
  const [other, today, op] = right ? [c.left, c.right, c.op] : [c.right, c.left, FLIPPED[c.op]];
  const day = today.days ?? 0;
  return {
    of: JSON.stringify(other),
    first: op === "gt" ? day + 1 : op === "gte" || op === "eq" ? day : -Infinity,
    last: op === "lt" ? day - 1 : op === "lte" || op === "eq" ? day : Infinity,
  };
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
  const [da, db] = [days(a), days(b)];
  if (da && db && da.of === db.of && da.first >= db.first && da.last <= db.last) return true;
  const [va, vb] = [values(a), values(b)];
  return Boolean(va && vb && va.of === vb.of && va.list.every((v) => vb.list.includes(v)));
}

const covered = (list: Node[], by: Node[], mode: "true" | "possible") =>
  list.every((c) => implies(c, { op: "or", args: by }, mode));

/**
 * Does the `when` of an error stop everything that it stopped before? It stops when it is true or
 * unknown, as a forbid does.
 */
export const stopsAsMuch = (before: unknown, after: unknown): boolean =>
  implies(normalize(before), normalize(after), "possible");

export type PolicyChange = "same" | "narrower" | "wider" | "public" | "unclear";

/**
 * Compares who a policy lets through. "wider" means that everyone who got through before still
 * does. "unclear" means that neither direction could be proven, so a person must read the rule.
 */
export function comparePolicies(before: Policy, after: Policy): PolicyChange {
  const [old, now] = [normalize(before), normalize(after)];
  const notWider =
    covered(now.permit, old.permit, "true") && covered(old.forbid, now.forbid, "possible");
  const notNarrower =
    covered(old.permit, now.permit, "true") && covered(now.forbid, old.forbid, "possible");
  if (notWider) return notNarrower ? "same" : "narrower";
  const isPublic = (list: Node[]) => list.some((c) => c.lit === true);
  if (isPublic(now.permit) && !isPublic(old.permit)) return "public";
  return notNarrower ? "wider" : "unclear";
}

const SIGNS: Record<string, string> = {
  eq: "=",
  neq: "!=",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
  in: "in",
  contains: "contains",
  starts_with: "starts with",
};
/** A variable or a value as people read it: `request.today + 14 days`. */
export function showOperand(o: any): string {
  if (!o?.var) return JSON.stringify(o?.lit);
  if (!o.days) return o.var;
  const count = Math.abs(o.days);
  return `${o.var} ${o.days < 0 ? "-" : "+"} ${count} ${count === 1 ? "day" : "days"}`;
}

/** A condition as one line that a person can read: `row.owner_id = actor.id and row.open = true`. */
export function showCondition(c: any, inner = false): string {
  if (typeof c !== "object" || c === null) return JSON.stringify(c) ?? "nothing";
  if (c.lit === true) return "always";
  if (c.lit === false) return "never";
  if ((c.op === "and" || c.op === "or") && Array.isArray(c.args)) {
    const text = c.args.map((a: Node) => showCondition(a, true)).join(` ${c.op} `);
    return inner ? `(${text})` : text;
  }
  if (c.op === "is_null") return `${showOperand(c.arg)} is null`;
  if (c.op === "not" && c.arg?.op === "is_null") return `${showOperand(c.arg.arg)} is not null`;
  if (c.op === "not") return `not ${showCondition(c.arg, true)}`;
  if (c.op === "exists") {
    return `exists ${c.root}.${c.relation} as ${c.alias} where ${showCondition(c.where, true)}`;
  }
  const sign = own(SIGNS, c.op);
  return sign ? `${showOperand(c.left)} ${sign} ${showOperand(c.right)}` : JSON.stringify(c);
}

/** What was taken out of a policy and what was put in, one line for each condition. */
export function showPolicyChange(before: Policy, after: Policy): string {
  const lines: string[] = [];
  for (const part of ["permit", "forbid"] as const) {
    const [old, now] = [before[part] ?? [], after[part] ?? []];
    const only = (list: unknown[], other: unknown[]) =>
      list.filter((c) => !other.some((o) => sameCondition(c, o)));
    for (const c of only(old, now)) lines.push(`${part}, removed: ${showCondition(c)}`);
    for (const c of only(now, old)) lines.push(`${part}, added: ${showCondition(c)}`);
  }
  return lines.join("\n");
}
