import { type Condition, e } from "./conditions.ts";

export interface Policy {
  permit: Condition[];
  forbid: Condition[];
}

/** `subject` is "row" in visibility and "target" in a command. */
type ToCondition = (subject: string) => Condition;

export interface Rule<Effect extends "allow" | "forbid" = "allow" | "forbid"> {
  readonly __rule: Effect;
  readonly condition: ToCondition;
  /** The parts of any(). They become separate lines in the policy. */
  readonly parts?: Rule[];
}
export type AllowRule = Rule<"allow">;
export type ForbidRule = Rule<"forbid">;
export type PolicyInput =
  Rule | { permit?: AllowRule | readonly AllowRule[]; forbid?: ForbidRule | readonly ForbidRule[] };

type ActorKind = "user" | "service" | "agent" | "anonymous";

function oneOf(variable: string, values: string[], name: string): ToCondition {
  if (values.length === 0) throw new Error(`${name}() needs at least one value.`);
  return () => (values.length === 1 ? e.eq(variable, e.lit(values[0]!)) : e.in(variable, values));
}

function checkRule(rule: Rule, where: string): Rule {
  if (rule?.__rule) return rule;
  throw new Error(`${where} takes allow.* or forbid.* rules. Wrap a condition in .where(...).`);
}

function shared<Effect extends "allow" | "forbid">(effect: Effect) {
  const rule = (condition: ToCondition, parts?: Rule[]): Rule<Effect> =>
    parts ? { __rule: effect, condition, parts } : { __rule: effect, condition };
  const group = (rules: Rule[], name: string) => {
    if (rules.length === 0) throw new Error(`${effect}.${name}() needs at least one rule.`);
    for (const r of rules) {
      checkRule(r, `${effect}.${name}()`);
      if (effect === "allow" && r.__rule === "forbid") {
        throw new Error(`A forbid rule cannot be inside allow.${name}(). Use { permit, forbid }.`);
      }
    }
    return rules;
  };
  return {
    role: (...roles: string[]) => rule(oneOf("actor.role", roles, `${effect}.role`)),
    actorKind: (...kinds: ActorKind[]) => rule(oneOf("actor.kind", kinds, `${effect}.actorKind`)),
    /** The row is the caller's own user. */
    self: () => rule((subject) => e.eq(e.var(`${subject}.id`), "actor.id")),
    /**
     * The field holds the caller's id. `created_by_id` can be empty, and an unknown forbid forbids
     * everyone, so forbid.owner() says "not empty, and the caller's" for that field.
     */
    owner: (field = "created_by_id") =>
      rule((subject) => {
        const holder = e.var(`${subject}.${field}`);
        const own = e.eq(holder, "actor.id");
        return effect === "forbid" && field === "created_by_id"
          ? e.and(e.notNull(holder), own)
          : own;
      }),
    where: (condition: Condition) => rule(() => condition),
    /** At least one rule holds. */
    any: (...rules: Rule[]) =>
      rule((s) => e.or(...group(rules, "any").map((r) => r.condition(s))), group(rules, "any")),
    /** Every rule holds. */
    all: (...rules: Rule[]) =>
      rule(
        (s) => e.and(...group(rules, "all").map((r) => r.condition(s))),
        void group(rules, "all"),
      ),
  };
}

export const allow = {
  ...shared("allow"),
  /** Everyone, also callers who are not signed in. */
  public: (): AllowRule => ({ __rule: "allow", condition: () => ({ lit: true }) }),
  authenticated: (): AllowRule => ({ __rule: "allow", condition: () => e.notNull("actor.id") }),
};
export const forbid = shared("forbid");

const flat = (rules: readonly Rule[]): Rule[] =>
  rules.flatMap((r) => (r.parts ? flat(r.parts) : [r]));

export function toPolicy(input: PolicyInput, subject: "row" | "target", where: string): Policy {
  if (typeof input !== "object" || input === null) throw new Error(`${where} needs a rule.`);
  if (Array.isArray(input)) {
    throw new Error(
      `${where} is a list, and one rule goes here. Put the list inside permit: { permit: [a, b] }, or write allow.any(a, b).`,
    );
  }
  if ("op" in input || "lit" in input) {
    throw new Error(`${where} is a condition. Wrap it in allow.where(...).`);
  }
  const lists =
    "__rule" in input
      ? {
          permit: input.__rule === "allow" ? [input] : [],
          forbid: input.__rule === "forbid" ? [input] : [],
        }
      : input;
  for (const key of Object.keys(lists)) {
    if (key !== "permit" && key !== "forbid") {
      throw new Error(`${where} has the unknown key "${key}". Use permit and forbid.`);
    }
  }
  const conditions = (effect: "permit" | "forbid") => {
    const rules = [(lists[effect] ?? []) as Rule | readonly Rule[]].flat();
    for (const r of rules) {
      checkRule(r, `${where}.${effect}`);
      if (effect === "permit" && r.__rule === "forbid") {
        throw new Error(`${where}.permit has a forbid rule. Move it to forbid.`);
      }
      if (effect === "forbid" && r.__rule === "allow") {
        throw new Error(`${where}.forbid has an allow rule. Use forbid.* there.`);
      }
    }
    return flat(rules).map((r) => r.condition(subject));
  };
  return { permit: conditions("permit"), forbid: conditions("forbid") };
}
