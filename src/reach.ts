import { entityFields, entityRelations, type VardDocument } from "vard-format";
import { own } from "./refs.ts";

type Obj = Record<string, any>;
/** What a condition can be: null is unknown. */
type Outcome = boolean | null;
const EVERY: Outcome[] = [true, false, null];

/** A value that is not known here: ANY may be null, and SOME is not. */
const ANY = Symbol("any");
const SOME = Symbol("some");
type Value = string | number | boolean | readonly unknown[] | null | typeof ANY | typeof SOME;

/** A caller, as far as the document alone tells. */
interface Caller {
  /** null for a caller who is not signed in. */
  role: string | null;
  actor: Record<string, Value>;
}

const and3 = (a: Outcome, b: Outcome) =>
  a === false || b === false ? false : a === null || b === null ? null : true;
const or3 = (a: Outcome, b: Outcome) =>
  a === true || b === true ? true : a === null || b === null ? null : false;

/**
 * The outcomes that a condition can have. Every value that is not known can be anything, each on
 * its own, so an outcome that can happen is never left out, and one too many may be there.
 */
function outcomes(c: Obj, read: (name: string) => Value, exists: (c: Obj) => Outcome[]): Outcome[] {
  const inner = (part: Obj) => outcomes(part, read, exists);
  const value = (side: Obj): Value => (side.var === undefined ? side.lit : read(side.var));
  if (c.op === undefined) return [c.lit];
  if (c.op === "and" || c.op === "or") {
    const join = c.op === "and" ? and3 : or3;
    return c.args
      .map(inner)
      .reduce((xs: Outcome[], ys: Outcome[]) => [
        ...new Set(xs.flatMap((x) => ys.map((y) => join(x, y)))),
      ]);
  }
  if (c.op === "not") return inner(c.arg).map((x) => (x === null ? null : !x));
  if (c.op === "exists") return exists(c);
  if (c.op === "is_null") {
    const found = value(c.arg);
    return found === ANY ? [true, false] : [found === null];
  }
  const [left, right] = [value(c.left), value(c.right)];
  if (left === null || right === null) return [null];
  if (typeof left === "symbol" || typeof right === "symbol") return EVERY;
  if (c.op === "eq") return [left === right];
  if (c.op === "neq") return [left !== right];
  if (c.op === "in" && Array.isArray(right)) return [right.includes(left)];
  return EVERY;
}

const actorOr = (caller: Caller, name: string, other: (root: string, field: string) => Value) => {
  const [root, field] = name.split(".") as [string, string];
  return root === "actor" ? (own(caller.actor, field) ?? null) : other(root, field);
};

/** False only when the policy can never say yes to this caller, whatever is stored. */
function mayAllow(policy: Obj, caller: Caller): boolean {
  const of = (c: Obj) =>
    outcomes(
      c,
      (name) => actorOr(caller, name, () => ANY),
      () => EVERY,
    );
  return (
    policy.permit.some((c: Obj) => of(c).includes(true)) &&
    policy.forbid.every((c: Obj) => of(c).includes(false))
  );
}

/** Everyone who may call something with these clients: one for each role, and the anonymous. */
function callersOf(doc: VardDocument, clients: string[]): Caller[] {
  return clients.flatMap((name): Caller[] => {
    const kind: string = own<Obj>(doc.clients, name)!.actor_kind;
    if (kind === "anonymous") {
      return [{ role: null, actor: { id: null, role: null, kind } }];
    }
    return (doc.roles as string[]).map((role) => ({
      role,
      actor: { id: SOME, role, kind },
    }));
  });
}

/** A `where` that no row fits for some callers, only because of fields that they may not read. */
export interface Empty {
  where: string;
  /** Only totals, so the answer is one row with zeros, and not an empty list. */
  onlyTotals: boolean;
  /** As `Entity.field`. */
  fields: string[];
  /** The roles, and null for a caller who is not signed in. */
  roles: (string | null)[];
}

/**
 * The views and includes whose `where` can never be true for a caller who can see the rows, and
 * could be if the caller could read the fields in it. Such a field is null in a `where`. A rule
 * that depends on the row may let the caller read it, so nothing is said about that.
 */
export function emptyFor(doc: VardDocument): Empty[] {
  const found: Empty[] = [];
  const seesRows = (entity: string, caller: Caller) =>
    mayAllow(own<Obj>(doc.entities, entity)!.visibility.row, caller);
  const mayRead = (entity: string, field: string, caller: Caller) => {
    const { open, fields } = own<Obj>(doc.entities, entity)!.visibility;
    if (field === "id" || open.includes(field)) return true;
    const rule = own<Obj>(fields, field);
    return rule !== undefined && mayAllow(rule, caller);
  };

  /** Can it be true? `hidden` says which of the fields that the caller may not read are null. */
  const canMatch = (
    where: Obj,
    entity: string,
    caller: Caller,
    hidden: (field: string) => boolean,
  ): boolean => {
    const scope: Record<string, string> = { row: entity };
    const isNull = (of: string, field: string) =>
      !mayRead(of, field, caller) && hidden(`${of}.${field}`);
    const read = (name: string) =>
      actorOr(caller, name, (root, field) => {
        const of = own(scope, root);
        return of !== undefined && isNull(of, field) ? null : ANY;
      });
    const exists = (c: Obj): Outcome[] => {
      let here = own(scope, c.root)!;
      for (const step of c.relation.split(".")) {
        const relation = own(entityRelations(doc, here), step);
        if (!relation || relation.kind === "choice") return EVERY;
        const holder = relation.kind === "one" ? here : relation.target;
        if (isNull(holder, relation.foreign_key)) return [false];
        here = relation.target;
        if (!seesRows(here, caller)) return [false];
      }
      scope[c.alias] = here;
      return outcomes(c.where, read, exists).includes(true) ? [true, false] : [false];
    };
    return outcomes(where, read, exists).includes(true);
  };

  /** The fields that stop the caller, or undefined when the `where` can be true, or never is. */
  const stoppedBy = (where: Obj, entity: string, caller: Caller): string[] | undefined => {
    const read = new Set<string>();
    if (canMatch(where, entity, caller, (field) => Boolean(read.add(field)))) return undefined;
    if (!canMatch(where, entity, caller, () => false)) return undefined;
    const alone = [...read].filter((one) => !canMatch(where, entity, caller, (f) => f === one));
    return (alone.length > 0 ? alone : [...read]).sort();
  };

  /** `callers` can reach this place. Those that the `where` stops do not reach what is inside. */
  const visit = (node: Obj, entity: string, callers: Caller[], place: string) => {
    let inside = callers;
    if (node.where) {
      const stopped = new Map<string | null, string[]>();
      for (const caller of callers) {
        const fields = stoppedBy(node.where, entity, caller);
        if (fields) stopped.set(caller.role, fields);
      }
      inside = callers.filter((c) => canMatch(node.where, entity, c, () => true));
      // The same role from another client may get rows.
      for (const { role } of inside) stopped.delete(role);
      const onlyTotals = node.totals !== undefined && node.fields.length === 0;
      const groups = new Map<string, Empty>();
      for (const [role, fields] of stopped) {
        const key = fields.join();
        const group = groups.get(key) ?? { where: place, onlyTotals, fields, roles: [] };
        group.roles.push(role);
        groups.set(key, group);
      }
      found.push(...groups.values());
    }
    for (const [name, include] of Object.entries<Obj>(node.include ?? {})) {
      const relation = own(entityRelations(doc, entity), name);
      if (!relation || relation.kind === "choice") continue;
      const { target, foreign_key } = relation;
      const holder = relation.kind === "one" ? entity : target;
      const reach = inside.filter((c) => mayRead(holder, foreign_key, c) && seesRows(target, c));
      visit(include, target, reach, `${place}.include.${name}`);
    }
  };

  for (const [name, view] of Object.entries<Obj>(doc.views)) {
    const callers = callersOf(doc, view.clients).filter((c) => seesRows(view.from, c));
    visit(view, view.from, callers, name);
  }
  return found;
}

/** A comparison that starts with a word that is also the name of a field. */
export interface FieldAsWord {
  where: string;
  word: string;
  /** The variable it is compared with. */
  other: string;
  /** How the field is written. */
  write: string;
}

/**
 * Comparisons such as `e.contains("receiver", "param.q")`, where "row." was left out. Only a word
 * on the left is looked at: on the right it is the usual place for a value, as in
 * `e.eq("row.kind", "status")`. So is the left of `e.in("road", "row.tags")`.
 */
export function fieldsAsWords(doc: VardDocument): FieldAsWord[] {
  const found: FieldAsWord[] = [];
  /** `scope` has the names that can be read under each word, the inner one first. */
  const visit = (c: Obj, scope: [root: string, entity: string][], sent: Obj, where: string) => {
    if (c.args) {
      for (const part of c.args) visit(part, scope, sent, where);
    } else if (c.op === "not") visit(c.arg, scope, sent, where);
    else if (c.op === "exists") {
      let here = scope.find(([root]) => root === c.root)![1];
      for (const step of c.relation.split(".")) {
        const relation = own(entityRelations(doc, here), step);
        if (!relation || relation.kind === "choice") return;
        here = relation.target;
      }
      visit(c.where, [[c.alias, here], ...scope], sent, where);
    } else if (c.right?.var && typeof c.left.lit === "string" && c.op !== "in") {
      const word = c.left.lit;
      const holder = scope.find(([, entity]) => Object.hasOwn(entityFields(doc, entity), word));
      const root = holder?.[0] ?? Object.keys(sent).find((key) => Object.hasOwn(sent[key], word));
      if (!root) return;
      const quoted = ["row", "target", "input", "param"].includes(root);
      const write = quoted ? `"${root}.${word}"` : `${root}.${word} without quotes`;
      found.push({ where, word, other: `"${c.right.var}"`, write });
    }
  };
  const policy = ({ permit, forbid }: Obj, scope: [string, string][], sent: Obj, where: string) => {
    for (const c of [...permit, ...forbid]) visit(c, scope, sent, where);
  };

  for (const [name, entity] of Object.entries<Obj>(doc.entities)) {
    policy(entity.visibility.row, [["row", name]], {}, `${name}.visibility.row`);
    for (const [field, rule] of Object.entries<Obj>(entity.visibility.fields ?? {})) {
      policy(rule, [["row", name]], {}, `${name}.visibility.fields.${field}`);
    }
    for (const [key, c] of Object.entries<Obj>(entity.invariants ?? {})) {
      visit(c, [["row", name]], {}, `${name}.invariants.${key}`);
    }
  }
  const filters = (node: Obj, entity: string, sent: Obj, where: string) => {
    if (node.where) visit(node.where, [["row", entity]], sent, where);
    for (const [name, include] of Object.entries<Obj>(node.include ?? {})) {
      const relation = own(entityRelations(doc, entity), name);
      if (!relation || relation.kind === "choice") continue;
      filters(include, relation.target, sent, `${where}.include.${name}`);
    }
  };
  for (const [name, view] of Object.entries<Obj>(doc.views)) {
    filters(view, view.from, { param: view.params ?? {} }, name);
  }
  for (const [name, command] of Object.entries<Obj>(doc.commands)) {
    const scope: [string, string][] = command.target ? [["target", command.target.entity]] : [];
    const sent = { input: command.input };
    policy(command.access, scope, sent, `${name}.access`);
    for (const [code, error] of Object.entries<any>(command.errors)) {
      if (error.when) visit(error.when, scope, sent, `${name}.errors.${code}`);
    }
  }
  return found;
}
