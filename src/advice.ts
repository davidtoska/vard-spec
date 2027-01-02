import type { VardDocument } from "vard-format";
import { showOperand } from "./policy-diff.ts";
import { emptyFor, fieldsAsWords } from "./reach.ts";
import { own } from "./refs.ts";

type Obj = Record<string, any>;

/** Does Node.js know this name of a time zone? An implementation that does not must not start. */
function knowsZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** The fields of `root` that a condition asks to be equal to the caller's id. */
function comparedWithCaller(condition: Obj, root: string): string[] {
  if (Array.isArray(condition.args)) {
    return condition.args.flatMap((part: Obj) => comparedWithCaller(part, root));
  }
  if (condition.op === "not") return comparedWithCaller(condition.arg, root);
  if (condition.op === "exists") return comparedWithCaller(condition.where, root);
  if (condition.op !== "eq") return [];
  const sides = [condition.left?.var, condition.right?.var];
  const other = sides.find((side) => side !== "actor.id");
  if (!sides.includes("actor.id") || !other?.startsWith(`${root}.`)) return [];
  return [other.slice(root.length + 1)];
}

/**
 * What vard build warns about in a document that is valid, one line for each. These are mistakes in
 * how the language is used: the document does what it says, and hardly what the author meant.
 */
export function advice(doc: VardDocument): string[] {
  const lines: string[] = [];

  const zone = doc.service.time_zone;
  if (zone !== undefined && !knowsZone(zone)) {
    lines.push(
      `Node.js does not know the time zone "${zone}" in service. A service with a zone that it does not know must not start. Use a name from the IANA time zone database, such as "Europe/Oslo".`,
    );
  }

  /** Only a User has the id of a caller, so these comparisons are never true for another id. */
  const notUser = (policy: Obj, root: "row" | "target", entity: string, where: string) => {
    const fields = [...policy.permit, ...policy.forbid].flatMap((c) => comparedWithCaller(c, root));
    for (const field of new Set(fields)) {
      if (field === "id") {
        if (entity === "User") continue;
        lines.push(
          `${where} compares the id of a ${entity} with the caller's id, and they are never the same. allow.self() and forbid.self() only have a meaning on User. For the one who made the row, or has it, use owner(...) with the field that holds the user.`,
        );
        continue;
      }
      const def = own(own<Obj>(doc.entities, entity)?.fields, field) as Obj | undefined;
      // A system field: created_by_id always refers to User, and the others are not ids.
      if (!def || def.references === "User") continue;
      lines.push(
        `${where} compares "${field}" with the caller's id, and "${field}" ${def.references ? `refers to ${def.references}` : "does not refer to User"}. owner("${field}") needs a field made with f.ref(User).`,
      );
    }
  };
  for (const [name, entity] of Object.entries<Obj>(doc.entities)) {
    notUser(entity.visibility.row, "row", name, `${name}.visibility.row`);
    for (const [field, policy] of Object.entries<Obj>(entity.visibility.fields ?? {})) {
      notUser(policy, "row", name, `${name}.visibility.fields.${field}`);
    }
  }

  for (const { where, word, other, write } of fieldsAsWords(doc)) {
    lines.push(
      `${where} compares the word "${word}" with ${other}, and there is a field with that name. To read the field, write ${write}. To compare with the word itself, write it last.`,
    );
  }
  for (const { where, onlyTotals, fields, roles } of emptyFor(doc)) {
    const named = roles.filter((role) => role !== null).map((role) => `"${role}"`);
    const callers = [
      ...(named.length > 0 ? [`the role${named.length > 1 ? "s" : ""} ${named.join(", ")}`] : []),
      ...(roles.includes(null) ? ["callers who are not signed in"] : []),
    ];
    const gives = onlyTotals ? "always gives totals of zero to" : "never gives a row to";
    lines.push(
      `${where} ${gives} ${callers.join(" and ")}: its where reads ${fields.join(" and ")}, which they may not read, and a field that may not be read is null there. Let them read it, with a rule under fields: { ... } in the visibility of the entity. If this is not for them, say who it is for in the where, such as e.in("actor.role", ["<role>"]).`,
    );
  }

  for (const [name, command] of Object.entries<Obj>(doc.commands)) {
    const entity = command.target?.entity;
    if (!entity) continue;
    notUser(command.access, "target", entity, `${name}.access`);
    for (const field of own<Obj>(command.writes, entity)?.update ?? []) {
      const input = own<Obj>(command.input, field);
      const usual = input?.default;
      if (usual === undefined) continue;
      if (usual?.var) {
        // The day or the time something is done is what a command that finishes it should store.
        // When the field has such a default itself, it may have followed the field by mistake.
        if (!own<Obj>(own<Obj>(doc.entities, entity)?.fields, field)?.default?.var) continue;
        lines.push(
          `${name} updates "${field}", and its input "${field}" has a default, as the field has when a row is created. A caller who leaves it out sets the stored value to ${showOperand(usual)}, as it is at this request. If that is not what the command is for, declare the input without the default, such as f.${input?.type}().optional().`,
        );
        continue;
      }
      lines.push(
        `${name} updates "${field}", and its input "${field}" has a default. A caller who leaves it out sets the stored value back to the default. Declare the input without it, such as f.bool().optional().`,
      );
    }
  }
  return lines;
}
