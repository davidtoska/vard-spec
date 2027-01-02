import assert from "node:assert/strict";
import { test } from "node:test";
import { type Condition, e } from "../src/conditions.ts";
import type { Policy } from "../src/policy.ts";
import {
  comparePolicies,
  showCondition,
  showPolicyChange,
  stopsAsMuch,
} from "../src/policy-diff.ts";

const policy = (permit: Condition[], forbid: Condition[] = []): Policy => ({ permit, forbid });
const hr = e.eq("actor.role", "hr");
const owner = e.eq("row.owner_id", "actor.id");
const signedIn = e.notNull("actor.id");

test("the usual changes", () => {
  const cases: [Policy, Policy, string][] = [
    [policy([hr, owner]), policy([owner, hr]), "same"],
    [policy([e.or(hr, owner)]), policy([hr, owner]), "same"],
    [policy([hr]), policy([hr, owner]), "wider"],
    [policy([hr, owner]), policy([hr]), "narrower"],
    [policy([signedIn]), policy([owner]), "narrower"],
    [policy([owner]), policy([signedIn]), "wider"],
    [policy([hr]), policy([e.always()]), "public"],
    [policy([hr], [owner]), policy([hr]), "wider"],
    [policy([hr]), policy([hr], [owner]), "narrower"],
    [policy([hr]), policy([e.in("actor.role", ["hr", "boss"])]), "wider"],
    [policy([e.in("actor.role", ["hr", "boss"])]), policy([hr]), "narrower"],
    [policy([hr]), policy([owner]), "unclear"],
  ];
  for (const [before, after, expected] of cases) {
    assert.equal(comparePolicies(before, after), expected, JSON.stringify([before, after]));
  }
});

// Every caller and row that the small conditions below can tell apart.
type World = Record<string, string | number | null>;
const WORLDS: World[] = [];
for (const [id, role] of [
  [null, null],
  ["u1", null],
  ["u1", "hr"],
  ["u1", "boss"],
  ["u1", "temp"],
]) {
  for (const owner_id of [null, "u1", "u2"]) {
    for (const status of [null, "open", "closed"]) {
      WORLDS.push({
        "actor.id": id!,
        "actor.role": role!,
        "row.owner_id": owner_id,
        "row.status": status,
      });
    }
  }
}

/** Chapter 2 of the standard. null is unknown. */
function evaluate(c: any, world: World): boolean | null {
  if ("lit" in c) return c.lit;
  const value = (x: any) => {
    if (!("var" in x)) return x.lit;
    const found = world[x.var]!;
    return typeof found === "number" ? found + (x.days ?? 0) : found;
  };
  if (c.op === "not") {
    const inner = evaluate(c.arg, world);
    return inner === null ? null : !inner;
  }
  if (c.op === "is_null") return value(c.arg) === null;
  if (c.op === "and" || c.op === "or") {
    const parts = c.args.map((a: any) => evaluate(a, world));
    const decides = c.op === "or";
    if (parts.includes(decides)) return decides;
    return parts.includes(null) ? null : !decides;
  }
  const [left, right] = [value(c.left), value(c.right)];
  if (left === null || right === null) return null;
  if (c.op === "in") return right.includes(left);
  if (c.op === "lt") return left < right;
  if (c.op === "lte") return left <= right;
  if (c.op === "gt") return left > right;
  if (c.op === "gte") return left >= right;
  return (left === right) === (c.op === "eq");
}
const passes = (p: Policy, world: World) =>
  p.permit.some((c) => evaluate(c, world) === true) &&
  p.forbid.every((c) => evaluate(c, world) === false);

/** Compares many random policies made of these conditions with what they do in these worlds. */
function compareRandom(LEAVES: Condition[], worlds: World[], rounds: number) {
  let seed = 1;
  const random = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const condition = (depth: number): Condition => {
    const kind = depth === 0 ? 9 : random(10);
    if (kind > 4) return LEAVES[random(LEAVES.length)]!;
    if (kind === 0) return e.not(condition(depth - 1));
    const args = [condition(depth - 1), condition(depth - 1)];
    return kind < 3 ? e.and(...args) : e.or(...args);
  };
  const some = (max: number) => Array.from({ length: random(max + 1) }, () => condition(2));
  const seen: Record<string, number> = {};
  for (let i = 0; i < rounds; i++) {
    const before = policy(some(2), some(1));
    // Often a small change, so that all the outcomes come up.
    const after = random(2)
      ? policy([...before.permit, ...some(1)], before.forbid)
      : policy(some(2), some(1));
    const [a, b] = random(2) ? [before, after] : [after, before];
    const result = comparePolicies(a, b);
    seen[result] = (seen[result] ?? 0) + 1;
    const gained = worlds.some((w) => passes(b, w) && !passes(a, w));
    const lost = worlds.some((w) => passes(a, w) && !passes(b, w));
    if (result === "same") assert.ok(!gained && !lost, JSON.stringify([a, b]));
    if (result === "narrower") assert.ok(!gained, JSON.stringify([a, b]));
    if (result === "wider") assert.ok(!lost, JSON.stringify([a, b]));

    // The same conditions as the `when` of an error, which stops when it is true or unknown.
    const [x, y] = [condition(1), condition(1)];
    const stops = stopsAsMuch(x, y);
    seen[`stops ${stops}`] = (seen[`stops ${stops}`] ?? 0) + 1;
    if (stops) {
      const through = worlds.some((w) => evaluate(x, w) !== false && evaluate(y, w) === false);
      assert.ok(!through, JSON.stringify([x, y]));
    }
  }
  return seen;
}

test("a policy that lets more through is never called the same or narrower", () => {
  const leaves: Condition[] = [
    hr,
    owner,
    signedIn,
    e.always(),
    { lit: false },
    e.in("actor.role", ["hr", "boss"]),
    e.in("actor.role", []),
    e.neq("actor.role", "hr"),
    e.eq("row.status", "open"),
    e.in("row.status", ["open", "closed"]),
    e.neq("row.status", "open"),
    e.isNull("row.owner_id"),
    e.isNull("actor.role"),
    e.neq("row.owner_id", "actor.id"),
  ];
  const seen = compareRandom(leaves, WORLDS, 40_000);
  for (const outcome of ["same", "narrower", "wider", "public", "unclear"]) {
    assert.ok(seen[outcome]! > 500, outcome);
  }
  assert.ok(seen["stops true"]! > 500 && seen["stops false"]! > 500);
});

test("the number of days is a part of the rule", () => {
  const due = (days?: number) => e.lte("row.due_on", e.today(days));
  const cases: [Condition, Condition, string][] = [
    [due(14), due(365), "wider"],
    [due(365), due(14), "narrower"],
    [due(), due(1), "wider"],
    [due(-1), due(), "wider"],
    [e.gte("row.due_on", e.today(-30)), e.gte("row.due_on", e.today(-7)), "narrower"],
    [e.gte(e.today(14), "row.due_on"), e.gte(e.today(15), "row.due_on"), "wider"],
    // Before day 8 is the same as day 7 at the latest.
    [e.lt("row.due_on", e.today(8)), due(7), "same"],
    [e.eq("row.due_on", e.today(3)), due(3), "wider"],
    [e.eq("row.due_on", e.today(3)), due(2), "unclear"],
    [e.neq("row.due_on", e.today(3)), e.neq("row.due_on", e.today(4)), "unclear"],
    [due(14), e.lte("row.starts_on", e.today(14)), "unclear"],
    [due(14), e.gte("row.due_on", e.today(14)), "unclear"],
    // No days at all is written in two ways in a document, and is one rule.
    [due(), e.lte("row.due_on", { var: "request.today", days: 0 }), "same"],
  ];
  for (const [before, after, expected] of cases) {
    const shown = `${showCondition(before)} -> ${showCondition(after)}`;
    assert.equal(comparePolicies(policy([before]), policy([after])), expected, shown);
  }
  // In a forbid, more days let fewer through.
  assert.equal(comparePolicies(policy([hr], [due(14)]), policy([hr], [due(7)])), "wider");
  // A fixed day on the other side: the variable is not only its name.
  const fixed = (days: number) => e.in(e.today(days), ["2027-01-01", "2027-01-02"]);
  assert.equal(comparePolicies(policy([fixed(1)]), policy([fixed(300)])), "unclear");

  const worlds: World[] = [];
  for (const due_on of [null, 8, 9, 10, 11, 12]) {
    for (const starts_on of [null, 9, 11]) {
      worlds.push({ "request.today": 10, "row.due_on": due_on, "row.starts_on": starts_on });
    }
  }
  const leaves = [-1, 0, 1].flatMap((days) =>
    (["lt", "lte", "gt", "gte", "eq", "neq"] as const).flatMap((op) => [
      e[op]("row.due_on", e.today(days)),
      e[op](e.today(days), "row.due_on"),
      e[op]("row.starts_on", e.today(days)),
    ]),
  );
  const seen = compareRandom([...leaves, e.isNull("row.due_on"), e.always()], worlds, 40_000);
  for (const outcome of ["same", "narrower", "wider", "unclear"]) {
    assert.ok(seen[outcome]! > 500, outcome);
  }
  assert.ok(seen["stops true"]! > 500 && seen["stops false"]! > 500);
});

test("a condition is shown as a line to read, and a policy as what went in and out", () => {
  const inProject = e.exists("row.project", "p", (p) =>
    e.or(e.eq(p.owner_id, "actor.id"), e.not(e.in(p.status, ["closed", "old"]))),
  );
  assert.equal(
    showCondition(e.and(e.notNull("row.owner_id"), inProject)),
    'row.owner_id is not null and exists row.project as p where (p.owner_id = actor.id or not p.status in ["closed","old"])',
  );
  assert.equal(showCondition(e.always()), "always");
  assert.equal(showCondition(e.isNull("param.q")), "param.q is null");
  assert.equal(
    showCondition(e.lte("row.due_on", e.today(14))),
    "row.due_on <= request.today + 14 days",
  );
  assert.equal(
    showCondition(e.gt("row.due_on", e.today(-1))),
    "row.due_on > request.today - 1 day",
  );
  assert.equal(
    showPolicyChange(policy([hr, owner], [signedIn]), policy([owner, e.or(hr, signedIn)])),
    [
      'permit, removed: actor.role = "hr"',
      'permit, added: actor.role = "hr" or actor.id is not null',
      "forbid, removed: actor.id is not null",
    ].join("\n"),
  );
});
