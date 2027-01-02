import { compareDecimals, type VardDocument } from "vard-format";
import {
  comparePolicies,
  sameCondition,
  showCondition,
  showOperand,
  showPolicyChange,
  stopsAsMuch,
} from "./policy-diff.ts";
import { own } from "./refs.ts";

/** Explained in docs/diff.md. */
export const CHANGE_CODES = [
  "ACCESS_NARROWED",
  "ACCESS_WIDENED",
  "CHANGED",
  "CHOICE_SET_ADDED",
  "CHOICE_SET_REMOVED",
  "CLIENT_ADDED",
  "CLIENT_REMOVED",
  "COMMAND_ADDED",
  "COMMAND_REMOVED",
  "COUNT_CHANGED",
  "CREATOR_CHANGED",
  "DEFAULT_CHANGED",
  "EMIT_ADDED",
  "EMIT_REMOVED",
  "ENTITY_ADDED",
  "ENTITY_REMOVED",
  "ENUM_ADDED",
  "ENUM_REMOVED",
  "ERROR_ADDED",
  "ERROR_CHANGED",
  "ERROR_REMOVED",
  "EVENT_ADDED",
  "EVENT_REMOVED",
  "FIELD_ADDED",
  "FIELD_OPENED",
  "FIELD_REMOVED",
  "FILE_RULES_CHANGED",
  "FILTER_CHANGED",
  "IDEMPOTENCY_CHANGED",
  "INDEX_ADDED",
  "INDEX_REMOVED",
  "INPUT_ADDED",
  "INPUT_REMOVED",
  "INVARIANT_ADDED",
  "INVARIANT_CHANGED",
  "INVARIANT_REMOVED",
  "LIMITS_CHANGED",
  "NULLABLE_CHANGED",
  "ON_DELETE_CHANGED",
  "OPTIONAL_CHANGED",
  "ORDER_CHANGED",
  "OUTPUT_ADDED",
  "OUTPUT_REMOVED",
  "PAGE_CHANGED",
  "PORT_ADDED",
  "PORT_REMOVED",
  "PORT_UNUSED",
  "PORT_USED",
  "PUBLIC_ACCESS",
  "READ_ADDED",
  "READ_REMOVED",
  "RELATION_ADDED",
  "RELATION_REMOVED",
  "ROLE_ADDED",
  "ROLE_REMOVED",
  "SORT_ADDED",
  "SORT_REMOVED",
  "TARGET_CHANGED",
  "TEXT_CHANGED",
  "TYPE_CHANGED",
  "UNIQUE_CHANGED",
  "VALUE_ADDED",
  "VALUE_REMOVED",
  "VERSION_CHECK_CHANGED",
  "VIEW_ADDED",
  "VIEW_REMOVED",
  "WRITE_ADDED",
  "WRITE_REMOVED",
] as const;

/**
 * review: someone may see or do more than before, so a person should approve it.
 * breaking: existing clients may stop working.
 * data: rows that are already stored need attention.
 * info: safe.
 */
export type Level = "review" | "breaking" | "data" | "info";
export type ChangeCode = (typeof CHANGE_CODES)[number];
export interface Change {
  level: Level;
  code: ChangeCode;
  /** JSON Pointer to the place in the new document, or in the old one if it is removed. */
  path: string;
  message: string;
}

type Obj = Record<string, any>;
type Report = (level: Level, code: ChangeCode, path: string, message: string) => void;

const at = (path: string, key: string) =>
  `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
const same = (a: unknown, b: unknown) => sameCondition(a ?? null, b ?? null);
const show = (value: unknown) => (value === undefined ? "nothing" : JSON.stringify(value));
/** A default as people read it: a value, or "request.today + 14 days". */
const showDefault = (value: any) => (value?.var ? showOperand(value) : show(value));
/** What a total is made of: "count", or "sum of amount". */
const showTotal = (total: Obj) => (total.op === "sum" ? `sum of ${total.field}` : total.op);
const filter = (where: unknown) => (where === undefined ? "no filter" : showCondition(where));

/** Compares two valid documents. */
export function diff(before: VardDocument, after: VardDocument): Change[] {
  const changes: Change[] = [];
  const report: Report = (level, code, path, message) =>
    changes.push({ level, code, path, message });

  /** Calls the right function for every key that is in only one of the maps, or in both. */
  const each = (
    path: string,
    old: Obj = {},
    now: Obj = {},
    on: {
      added?: (item: any, path: string, name: string) => void;
      removed?: (item: any, path: string, name: string) => void;
      both?: (old: any, now: any, path: string, name: string) => void;
    },
  ) => {
    for (const name of new Set([...Object.keys(old), ...Object.keys(now)])) {
      const p = at(path, name);
      if (!Object.hasOwn(old, name)) on.added?.(now[name], p, name);
      else if (!Object.hasOwn(now, name)) on.removed?.(old[name], p, name);
      else on.both?.(old[name], now[name], p, name);
    }
  };
  const list = (
    path: string,
    old: string[] = [],
    now: string[] = [],
    on: { added?: (item: string) => void; removed?: (item: string) => void },
    order = "The order is different.",
  ) => {
    for (const item of now) if (!old.includes(item)) on.added?.(item);
    for (const item of old) if (!now.includes(item)) on.removed?.(item);
    // Those that are in both, so that a new item does not hide that the others have moved.
    const kept = now.filter((item) => old.includes(item));
    if (path && old.filter((item) => now.includes(item)).join() !== kept.join()) {
      report("info", "ORDER_CHANGED", path, order);
    }
  };
  /** Keys nobody has described above. Better one question too many than an access rule unseen. */
  const rest = (path: string, old: Obj, now: Obj, known: string[]) => {
    // A text only explains, so it is safe to add, change and remove.
    const say = (name: string, p: string, message: string) =>
      ["description", "label", "name"].includes(name)
        ? report("info", "TEXT_CHANGED", p, message)
        : report("review", "CHANGED", p, message);
    each(path, omit(old, known), omit(now, known), {
      added: (v, p, name) => say(name, p, `Is now ${show(v)}.`),
      removed: (v, p, name) => say(name, p, `Was ${show(v)} and is removed.`),
      both: (a, b, p, name) => {
        if (!same(a, b)) say(name, p, `Was ${show(a)}, is now ${show(b)}.`);
      },
    });
  };

  const isPerson = (doc: VardDocument, client: string) =>
    own<Obj>(doc.clients, client)?.actor_kind === "user";

  const policy = (path: string, old: any, now: any) => {
    const result = comparePolicies(old, now);
    if (result === "same") return;
    const detail = `\n${showPolicyChange(old, now)}`;
    if (result === "narrower")
      report("info", "ACCESS_NARROWED", path, `Fewer get through.${detail}`);
    else if (result === "public")
      report(
        "review",
        "PUBLIC_ACCESS",
        path,
        `Open to everyone, also without signing in.${detail}`,
      );
    else if (result === "wider")
      report(
        "review",
        "ACCESS_WIDENED",
        path,
        `More may get through. Everyone who got through before still does.${detail}`,
      );
    else
      report(
        "review",
        "ACCESS_WIDENED",
        path,
        `The rule is different. It may let fewer through or more: vard diff cannot tell, so read it.${detail}`,
      );
  };
  const clients = (path: string, old: string[], now: string[]) =>
    list("", old, now, {
      added: (c) =>
        report(
          "review",
          "CLIENT_ADDED",
          at(path, "clients"),
          `"${c}" (${own<Obj>(after.clients, c)?.actor_kind}) can now use this.`,
        ),
      removed: (c) =>
        report("breaking", "CLIENT_REMOVED", at(path, "clients"), `"${c}" can no longer use this.`),
    });

  // ── Fields ────────────────────────────────────────────────────────────────────────────────────

  const TYPE_KEYS = ["type", "scale", "array", "choice_set"];
  /** `array: false` is the same as no `array`. */
  const typeChanged = (old: Obj, now: Obj) =>
    Boolean(old.array) !== Boolean(now.array) ||
    TYPE_KEYS.some((k) => k !== "array" && !same(old[k], now[k]));
  /** The type as people write it: decimal(2), string[]. */
  const typeName = (field: Obj) => {
    const scale = field.scale === undefined ? "" : `(${field.scale})`;
    const set = field.choice_set === undefined ? "" : ` (choice set ${field.choice_set})`;
    return `${field.type}${scale}${set}${field.array ? "[]" : ""}`;
  };
  const typeMessage = (old: Obj, now: Obj) => `Was ${typeName(old)}, is now ${typeName(now)}.`;
  const FIELD_KEYS = [
    ...TYPE_KEYS,
    "nullable",
    "optional",
    "default",
    "constraints",
    "file",
    "description",
  ];

  /** What an id belongs to. On a value it is only said, and nothing is looked up because of it. */
  const references = (path: string, old: Obj, now: Obj) => {
    if (old.references === now.references) return;
    const of = (field: Obj) => field.references ?? "nothing";
    report(
      "info",
      "TEXT_CHANGED",
      at(path, "references"),
      `Was said to be the id of ${of(old)}, and is now said to be the id of ${of(now)}. The service does nothing else because of it.`,
    );
  };
  const VALUE_KEYS = [...FIELD_KEYS, "references"];

  /** Values sent by callers: params and inputs. */
  const incoming = (path: string, old: Obj | undefined, now: Obj | undefined) =>
    each(path, old, now, {
      added: (field, p) => {
        const free = field.optional || field.default !== undefined;
        report(
          free ? "info" : "breaking",
          "INPUT_ADDED",
          p,
          free ? "New, and may be left out." : "New, and must be sent.",
        );
      },
      removed: (_, p) =>
        report("breaking", "INPUT_REMOVED", p, "Requests that send it are refused."),
      both: (a, b, p) => {
        const free = (x: Obj) => Boolean(x.optional || x.default !== undefined);
        if (typeChanged(a, b)) report("breaking", "TYPE_CHANGED", p, typeMessage(a, b));
        if (free(a) !== free(b)) {
          report(
            free(b) ? "info" : "breaking",
            "OPTIONAL_CHANGED",
            p,
            free(b) ? "May now be left out." : "Must now be sent.",
          );
        }
        if (Boolean(a.nullable) !== Boolean(b.nullable)) {
          report(
            b.nullable ? "info" : "breaking",
            "NULLABLE_CHANGED",
            p,
            b.nullable ? "May now be null." : "Can no longer be null.",
          );
        }
        if (!same(a.default, b.default))
          report(
            "info",
            "DEFAULT_CHANGED",
            p,
            `Was ${showDefault(a.default)}, is now ${showDefault(b.default)}.`,
          );
        limits(p, a, b, "breaking");
        file(p, a, b);
        text(p, a, b);
        references(p, a, b);
        rest(p, a, b, VALUE_KEYS);
      },
    });
  /** Values sent to callers and receivers: outputs and payloads. */
  const outgoing = (path: string, old: Obj | undefined, now: Obj | undefined) =>
    each(path, old, now, {
      added: (_, p) => report("info", "OUTPUT_ADDED", p, "New."),
      removed: (_, p) => report("breaking", "OUTPUT_REMOVED", p, "Is no longer returned."),
      both: (a, b, p) => {
        if (typeChanged(a, b)) report("breaking", "TYPE_CHANGED", p, typeMessage(a, b));
        for (const key of ["nullable", "optional"] as const) {
          if (Boolean(a[key]) === Boolean(b[key])) continue;
          report(
            b[key] ? "breaking" : "info",
            key === "nullable" ? "NULLABLE_CHANGED" : "OPTIONAL_CHANGED",
            p,
            `${b[key] ? "May now" : "Can no longer"} be ${key === "nullable" ? "null" : "missing"}.`,
          );
        }
        limits(p, a, b, "info");
        text(p, a, b);
        references(p, a, b);
        rest(p, a, b, VALUE_KEYS);
      },
    });
  const limits = (path: string, old: Obj, now: Obj, whenStricter: Level) => {
    const [a, b] = [old.constraints ?? {}, now.constraints ?? {}];
    if (same(a, b)) return;
    const stricter = Object.keys(b).some((key) => {
      if (a[key] === undefined) return true;
      if (key === "pattern") return a[key] !== b[key];
      // A limit is a text for a decimal and a number for the rest, and the type may have changed.
      const order =
        typeof a[key] === "string" && typeof b[key] === "string"
          ? compareDecimals(b[key], a[key])
          : Math.sign(Number(b[key]) - Number(a[key]));
      return key.startsWith("min") ? order > 0 : order < 0;
    });
    report(
      stricter ? whenStricter : "info",
      "LIMITS_CHANGED",
      at(path, "constraints"),
      `Was ${show(old.constraints)}, is now ${show(now.constraints)}.`,
    );
  };
  const file = (path: string, old: Obj, now: Obj) => {
    if (same(old.file, now.file)) return;
    report(
      "review",
      "FILE_RULES_CHANGED",
      at(path, "file"),
      `Was ${show(old.file)}, is now ${show(now.file)}.`,
    );
  };
  const text = (path: string, old: Obj, now: Obj) => {
    if (old.description !== now.description)
      report("info", "TEXT_CHANGED", at(path, "description"), "The description is different.");
  };

  const stored = (path: string, old: Obj, now: Obj) =>
    each(path, old, now, {
      added: (field, p) => {
        // A stored list starts empty, also in the rows that are there.
        const free = field.nullable || field.array || field.default !== undefined;
        report(
          free ? "info" : "data",
          "FIELD_ADDED",
          p,
          free ? "New." : "New, and existing rows need a value.",
        );
      },
      removed: (_, p) =>
        report(
          "data",
          "FIELD_REMOVED",
          p,
          "The stored values are lost. If it has a new name, move them first.",
        ),
      both: (a, b, p) => {
        if (typeChanged(a, b)) {
          report("data", "TYPE_CHANGED", p, typeMessage(a, b));
          report(
            "breaking",
            "TYPE_CHANGED",
            p,
            `Views may return another type. ${typeMessage(a, b)}`,
          );
        }
        if (Boolean(a.nullable) !== Boolean(b.nullable)) {
          if (b.nullable) report("breaking", "NULLABLE_CHANGED", p, "Views may now return null.");
          else report("data", "NULLABLE_CHANGED", p, "Existing rows with null need a value.");
        }
        if (Boolean(a.unique) !== Boolean(b.unique)) {
          report(
            b.unique ? "data" : "info",
            "UNIQUE_CHANGED",
            p,
            b.unique ? "Existing rows must be different." : "Rows may now have the same value.",
          );
        }
        if (!same(a.default, b.default))
          report(
            "info",
            "DEFAULT_CHANGED",
            p,
            `Was ${showDefault(a.default)}, is now ${showDefault(b.default)}.`,
          );
        const [da, db] = [a.on_delete ?? "restrict", b.on_delete ?? "restrict"];
        if (da !== db) {
          report(
            db === "restrict" ? "info" : "review",
            "ON_DELETE_CHANGED",
            at(p, "on_delete"),
            `Was ${da}, is now ${db}.`,
          );
        }
        limits(p, a, b, "data");
        file(p, a, b);
        text(p, a, b);
        rest(p, a, b, [...FIELD_KEYS, "unique", "on_delete"]);
      },
    });

  // ── Entities ──────────────────────────────────────────────────────────────────────────────────

  const access = (entity: Obj, field: string) =>
    entity.visibility.open?.includes(field)
      ? "open"
      : (own(entity.visibility.fields, field) ?? "hidden");
  const visibility = (path: string, old: Obj, now: Obj) => {
    policy(at(path, "row"), old.visibility.row, now.visibility.row);
    const removed = Object.keys(old.fields).filter((name) => !Object.hasOwn(now.fields, name));
    const names = (x: Obj) => [
      ...(x.visibility.open ?? []),
      ...Object.keys(x.visibility.fields ?? {}),
    ];
    const was = (x: unknown) => (typeof x === "object" ? "had a rule of its own" : `was ${x}`);
    const is = (x: unknown) => (typeof x === "object" ? "has a rule of its own" : `is ${x}`);
    for (const field of new Set([...names(old), ...names(now)])) {
      const [a, b] = [access(old, field), access(now, field)];
      if (typeof a === "object" && typeof b === "object") {
        policy(at(at(path, "fields"), field), a, b);
        continue;
      }
      if (a === b) continue;
      // The place where the field is named now, or where it was named when it no longer is.
      const named = b === "hidden" ? a : b;
      const p = named === "open" ? at(path, "open") : at(at(path, "fields"), field);
      const wider = b === "open" || a === "hidden";
      const code = wider ? "ACCESS_WIDENED" : "ACCESS_NARROWED";
      if (!Object.hasOwn(old.fields, field) && Object.hasOwn(now.fields, field)) {
        // A new field was never hidden, and shows nothing old. But a field that is removed in the
        // same change may be the same data with a new name, and a guess here could hide that a
        // closed field was opened.
        const news = `"${field}" is new, and ${is(b)}.`;
        if (removed.length === 0) report("info", "FIELD_OPENED", p, news);
        else {
          const gone = removed.map((name) => `"${name}" (${was(access(old, name))})`).join(", ");
          report(
            "review",
            "ACCESS_WIDENED",
            p,
            `${news} It may be a field with a new name: ${gone} is removed in the same change. If it is, check that it shows no more than before.`,
          );
        }
      } else if (removed.includes(field)) {
        report(wider ? "review" : "info", code, p, `"${field}" is removed. It ${was(a)}.`);
      } else {
        const now = typeof b === "object" ? "now has a rule of its own" : `is now ${b}`;
        report(wider ? "review" : "info", code, p, `"${field}" ${was(a)}, and ${now}.`);
      }
    }
    rest(path, old.visibility, now.visibility, ["row", "open", "fields"]);
  };
  const isUnique = (index: Obj) => index.unique === true;
  const indexKey = (index: Obj) => index.fields.join(", ");

  rest("", before, after, [
    "service",
    "clients",
    "roles",
    "types",
    "choice_sets",
    "entities",
    "views",
    "commands",
    "events",
    "ports",
    "extensions",
  ]);
  each("/service", omit(before.service, ["time_zone"]), omit(after.service, ["time_zone"]), {
    added: (_, p) => report("info", "TEXT_CHANGED", p, "New."),
    removed: (_, p) => report("info", "TEXT_CHANGED", p, "Removed."),
    both: (a, b, p) =>
      a !== b && report("info", "TEXT_CHANGED", p, `Was ${show(a)}, is now ${show(b)}.`),
  });
  if (before.service.time_zone !== after.service.time_zone) {
    report(
      "review",
      "CHANGED",
      "/service/time_zone",
      `Was ${show(before.service.time_zone)}, is now ${show(after.service.time_zone)}. It decides which day it is, so every rule with request.today may say yes at other times.`,
    );
  }
  each("/clients", before.clients, after.clients, {
    added: (c, p) => report("info", "CLIENT_ADDED", p, `New ${c.actor_kind} client.`),
    removed: (_, p) => report("breaking", "CLIENT_REMOVED", p, "Can no longer call the service."),
    both: (a, b, p) => rest(p, a, b, []),
  });
  list("", before.roles, after.roles, {
    added: (r) =>
      report("review", "ROLE_ADDED", "/roles", `"${r}" gets everything that is open to all roles.`),
    removed: (r) => report("breaking", "ROLE_REMOVED", "/roles", `"${r}" is gone.`),
  });
  each("/types", before.types, after.types, {
    added: (_, p) => report("info", "ENUM_ADDED", p, "New."),
    removed: (_, p) => report("info", "ENUM_REMOVED", p, "No longer used."),
    both: (a, b, p) => {
      list(
        at(p, "values"),
        a.values,
        b.values,
        {
          added: (v) => report("info", "VALUE_ADDED", p, `"${v}" is new. Clients must handle it.`),
          removed: (v) => {
            report("breaking", "VALUE_REMOVED", p, `"${v}" is refused.`);
            report("data", "VALUE_REMOVED", p, `Rows with "${v}" need another value.`);
          },
        },
        "The order of the values is different. Rows that are sorted by this enum come in the new order.",
      );
      rest(p, a, b, ["values"]);
    },
  });
  each("/choice_sets", before.choice_sets, after.choice_sets, {
    added: (c, p) =>
      report(
        "review",
        "CHOICE_SET_ADDED",
        p,
        `Can be changed by ${c.managed_by_roles.join(", ")}.`,
      ),
    removed: (_, p) => report("breaking", "CHOICE_SET_REMOVED", p, "Its endpoints are gone."),
    both: (a, b, p) => {
      clients(p, a.clients, b.clients);
      list("", a.managed_by_roles, b.managed_by_roles, {
        added: (r) =>
          report(
            "review",
            "ACCESS_WIDENED",
            at(p, "managed_by_roles"),
            `"${r}" can now change the options.`,
          ),
        removed: (r) =>
          report(
            "info",
            "ACCESS_NARROWED",
            at(p, "managed_by_roles"),
            `"${r}" can no longer change the options.`,
          ),
      });
      if (!same(a.options, b.options)) {
        report(
          "info",
          "DEFAULT_CHANGED",
          at(p, "options"),
          `The set starts with other options. Those that are missing are added at the next start, and the options that are stored are not changed.\nWas: ${show(a.options)}\nIs now: ${show(b.options)}`,
        );
      }
      rest(p, a, b, ["clients", "managed_by_roles", "options"]);
    },
  });
  each("/entities", before.entities, after.entities, {
    added: (x, p) => {
      const open = x.visibility.row.permit.some((c: Obj) => c.lit === true);
      report(
        open ? "review" : "info",
        open ? "PUBLIC_ACCESS" : "ENTITY_ADDED",
        p,
        open ? "New, and open to everyone, also without signing in." : "New.",
      );
    },
    removed: (_, p) =>
      report(
        "data",
        "ENTITY_REMOVED",
        p,
        "All its rows are lost. If it has a new name, move them first.",
      ),
    both: (a, b, p) => {
      stored(at(p, "fields"), a.fields, b.fields);
      if ((a.track_creator ?? true) !== (b.track_creator ?? true)) {
        report(
          "data",
          "CREATOR_CHANGED",
          at(p, "track_creator"),
          `created_by_id is ${b.track_creator === false ? "removed" : "new"}.`,
        );
      }
      each(at(p, "relations"), a.relations, b.relations, {
        added: (_, q) => report("info", "RELATION_ADDED", q, "New."),
        removed: (_, q) => report("info", "RELATION_REMOVED", q, "Removed."),
        both: (x, y, q) => rest(q, x, y, []),
      });
      for (const unique of [true, false]) {
        const keys = (e: Obj) =>
          (e.indexes ?? []).filter((i: Obj) => isUnique(i) === unique).map(indexKey);
        list("", keys(a), keys(b), {
          added: (k) =>
            report(
              unique ? "data" : "info",
              "INDEX_ADDED",
              at(p, "indexes"),
              unique ? `Rows must now have different values in ${k}.` : `New for ${k}.`,
            ),
          removed: (k) => report("info", "INDEX_REMOVED", at(p, "indexes"), `Removed for ${k}.`),
        });
      }
      each(at(p, "invariants"), a.invariants, b.invariants, {
        added: (_, q) => report("data", "INVARIANT_ADDED", q, "Existing rows must fit it."),
        removed: (_, q) => report("info", "INVARIANT_REMOVED", q, "No longer enforced."),
        both: (x, y, q) => {
          if (!same(x, y))
            report(
              "data",
              "INVARIANT_CHANGED",
              q,
              `Was: ${showCondition(x)}\nIs now: ${showCondition(y)}`,
            );
        },
      });
      visibility(at(p, "visibility"), a, b);
      rest(p, a, b, [
        "fields",
        "track_creator",
        "relations",
        "indexes",
        "invariants",
        "visibility",
      ]);
    },
  });

  // ── Views ─────────────────────────────────────────────────────────────────────────────────────

  const selection = (path: string, old: Obj, now: Obj, exposed: boolean) => {
    const [groupedBefore, grouped] = [old.totals !== undefined, now.totals !== undefined];
    if (groupedBefore !== grouped) {
      report(
        "breaking",
        "TYPE_CHANGED",
        at(path, "totals"),
        grouped
          ? "Gave one item for each row, and now gives one for each group of rows."
          : "Gave one item for each group of rows, and now gives one for each row.",
      );
    }
    const stillGrouped = groupedBefore && grouped;
    list(
      // Groups are sorted by their fields, in the order they are written.
      stillGrouped ? at(path, "fields") : "",
      old.fields,
      now.fields,
      {
        added: (x) =>
          report(
            stillGrouped ? "breaking" : "info",
            "OUTPUT_ADDED",
            at(path, "fields"),
            stillGrouped
              ? `The rows are now grouped by "${x}" too, so there can be more groups, with other totals.`
              : `"${x}" is returned to those who may read it.`,
          ),
        removed: (x) =>
          report("breaking", "OUTPUT_REMOVED", at(path, "fields"), `"${x}" is no longer returned.`),
      },
      "The fields are in another order. Groups come in that order when the caller asks for no other.",
    );
    each(at(path, "totals"), old.totals, now.totals, {
      added: (x, p) => report("info", "OUTPUT_ADDED", p, `New: ${showTotal(x)}.`),
      removed: (_, p) => report("breaking", "OUTPUT_REMOVED", p, "Is no longer returned."),
      both: (x, y, p) => {
        if (!same(x, y))
          report("review", "CHANGED", p, `Was ${showTotal(x)}, is now ${showTotal(y)}.`);
      },
    });
    if (!same(old.where, now.where)) {
      report(
        exposed ? "review" : "info",
        "FILTER_CHANGED",
        at(path, "where"),
        `Other rows may be returned, but only those the caller may see.\nWas: ${filter(old.where)}\nIs now: ${filter(now.where)}`,
      );
    }
    each(at(path, "include"), old.include, now.include, {
      added: (_, p) => report("info", "OUTPUT_ADDED", p, "New."),
      removed: (_, p) => report("breaking", "OUTPUT_REMOVED", p, "Is no longer returned."),
      both: (a, b, p) => {
        selection(p, a, b, exposed);
        for (const key of ["sort_by", "limit"]) {
          if (!same(a[key], b[key]))
            report(
              "info",
              "PAGE_CHANGED",
              at(p, key),
              `Was ${show(a[key])}, is now ${show(b[key])}.`,
            );
        }
        rest(p, a, b, ["fields", "totals", "where", "include", "sort_by", "limit"]);
      },
    });
  };
  each("/views", before.views, after.views, {
    added: (v, p) => {
      const others = v.clients.filter((c: string) => !isPerson(after, c));
      report(
        others.length ? "review" : "info",
        "VIEW_ADDED",
        p,
        others.length ? `New for ${others.join(", ")}.` : "New.",
      );
    },
    removed: (_, p) => report("breaking", "VIEW_REMOVED", p, "Is gone."),
    both: (a, b, p) => {
      if (a.from !== b.from)
        report("breaking", "TYPE_CHANGED", at(p, "from"), `Was ${a.from}, is now ${b.from}.`);
      clients(p, a.clients, b.clients);
      incoming(at(p, "params"), a.params, b.params);
      selection(
        p,
        a,
        b,
        b.clients.some((c: string) => !isPerson(after, c)),
      );
      list("", a.sort_by, b.sort_by, {
        added: (x) => report("info", "SORT_ADDED", at(p, "sort_by"), `Can be sorted by "${x}".`),
        removed: (x) =>
          report(
            "breaking",
            "SORT_REMOVED",
            at(p, "sort_by"),
            `Can no longer be sorted by "${x}".`,
          ),
      });
      if (a.sort_by?.[0] !== b.sort_by?.[0])
        report(
          "info",
          "ORDER_CHANGED",
          at(p, "sort_by"),
          "The list starts with another field. A view has no order of its own: rows come by id unless the caller asks for an order. A client that uses the first field as its usual order shows another.",
        );
      if (Boolean(a.count) !== Boolean(b.count)) {
        report(
          b.count ? "info" : "breaking",
          "COUNT_CHANGED",
          at(p, "count"),
          b.count
            ? "Callers can ask for the number of rows."
            : "Callers can no longer ask for the number of rows.",
        );
      }
      for (const [key, usual] of [
        ["default_limit", 25],
        ["max_limit", 100],
      ] as const) {
        const [x, y] = [a[key] ?? usual, b[key] ?? usual];
        if (x !== y)
          report(
            key === "max_limit" && y < x ? "breaking" : "info",
            "PAGE_CHANGED",
            at(p, key),
            `Was ${x}, is now ${y}.`,
          );
      }
      rest(p, a, b, [
        "from",
        "clients",
        "params",
        "fields",
        "totals",
        "where",
        "include",
        "sort_by",
        "count",
        "default_limit",
        "max_limit",
      ]);
    },
  });

  // ── Commands ──────────────────────────────────────────────────────────────────────────────────

  const writes = (path: string, old: Obj, now: Obj) => {
    for (const entity of new Set([...Object.keys(old), ...Object.keys(now)])) {
      const [a, b] = [own(old, entity) ?? {}, own(now, entity) ?? {}];
      const p = at(path, entity);
      for (const key of ["create", "update"] as const) {
        const what = key === "create" ? "set in new rows" : "change";
        if (b[key] && !a[key])
          report("review", "WRITE_ADDED", at(p, key), `Can now ${key} ${entity} rows.`);
        list("", a[key], b[key], {
          added: (x) => report("review", "WRITE_ADDED", at(p, key), `Can now ${what} "${x}".`),
          removed: (x) =>
            report("info", "WRITE_REMOVED", at(p, key), `Can no longer ${what} "${x}".`),
        });
        if (a[key] && !b[key])
          report("info", "WRITE_REMOVED", at(p, key), `Can no longer ${key} ${entity} rows.`);
      }
      if (Boolean(a.delete) !== Boolean(b.delete)) {
        report(
          b.delete ? "review" : "info",
          b.delete ? "WRITE_ADDED" : "WRITE_REMOVED",
          at(p, "delete"),
          `${b.delete ? "Can now" : "Can no longer"} delete ${entity} rows.`,
        );
      }
      rest(p, a, b, ["create", "update", "delete"]);
    }
  };
  const target = (path: string, old: Obj | undefined, now: Obj | undefined) => {
    if (!old || !now) {
      if (old || now)
        report(
          "review",
          "TARGET_CHANGED",
          path,
          now ? "The command now has a target." : "The command no longer has a target.",
        );
      return;
    }
    if (Boolean(old.check_version) !== Boolean(now.check_version)) {
      report(
        now.check_version ? "breaking" : "review",
        "VERSION_CHECK_CHANGED",
        at(path, "check_version"),
        now.check_version
          ? "expected_version must be sent."
          : "Changes made by others can now be overwritten.",
      );
    }
    if (Boolean(old.allow_hidden) !== Boolean(now.allow_hidden)) {
      report(
        now.allow_hidden ? "review" : "info",
        now.allow_hidden ? "ACCESS_WIDENED" : "ACCESS_NARROWED",
        at(path, "allow_hidden"),
        `Rows the caller cannot read ${now.allow_hidden ? "can now" : "can no longer"} be used.`,
      );
    }
    rest(path, { ...old, field: old.field ?? "id" }, { ...now, field: now.field ?? "id" }, [
      "check_version",
      "allow_hidden",
    ]);
  };
  /** The `when` of an error can only stop a command, so less of it lets more through. */
  const stops = (condition: unknown) =>
    `The service now stops the command when this is true or unknown: ${showCondition(condition)}`;
  const when = (path: string, old: unknown, now: unknown) => {
    if (same(old, now)) return;
    if (old === undefined) return report("info", "ERROR_CHANGED", path, stops(now));
    if (now === undefined) {
      const was = `Was: ${showCondition(old)}`;
      return report(
        "review",
        "ERROR_CHANGED",
        path,
        `The service no longer stops the command itself. Only the handler can.\n${was}`,
      );
    }
    const safe = stopsAsMuch(old, now);
    report(
      safe ? "info" : "review",
      "ERROR_CHANGED",
      path,
      `${safe ? "Stops everything that it stopped before." : "It may let commands through that it stopped before: vard diff cannot tell, so read it."}\nWas: ${showCondition(old)}\nIs now: ${showCondition(now)}`,
    );
  };
  each("/commands", before.commands, after.commands, {
    added: (_, p) =>
      report("review", "COMMAND_ADDED", p, "New. Check who can run it and what it can change."),
    removed: (_, p) => report("breaking", "COMMAND_REMOVED", p, "Is gone."),
    both: (a, b, p) => {
      policy(at(p, "access"), a.access, b.access);
      clients(p, a.clients, b.clients);
      if (a.idempotency !== b.idempotency) {
        report(
          b.idempotency === "required" ? "breaking" : "info",
          "IDEMPOTENCY_CHANGED",
          at(p, "idempotency"),
          `Was ${a.idempotency}, is now ${b.idempotency}.`,
        );
      }
      incoming(at(p, "input"), a.input, b.input);
      outgoing(at(p, "output"), a.output, b.output);
      each(at(p, "errors"), a.errors, b.errors, {
        added: (x, q) =>
          report("info", "ERROR_ADDED", q, x.when ? `New. ${stops(x.when)}` : "New."),
        removed: (x, q) => {
          if (x.when === undefined) report("info", "ERROR_REMOVED", q, "No longer used.");
          else
            report(
              "review",
              "ERROR_REMOVED",
              q,
              `No longer used. The service stopped the command with it, and no longer does.\nWas: ${showCondition(x.when)}`,
            );
        },
        both: (x, y, q) => {
          const status = (error: any) => (typeof error === "object" ? error.status : error);
          if (status(x) !== status(y))
            report("breaking", "ERROR_CHANGED", q, `Status was ${status(x)}, is now ${status(y)}.`);
          when(at(q, "when"), x.when, y.when);
        },
      });
      target(at(p, "target"), a.target, b.target);
      writes(at(p, "writes"), a.writes, b.writes);
      list("", a.reads, b.reads, {
        added: (x) =>
          report("review", "READ_ADDED", at(p, "reads"), `The handler can now read all of ${x}.`),
        removed: (x) =>
          report("info", "READ_REMOVED", at(p, "reads"), `The handler can no longer read ${x}.`),
      });
      list("", a.emits, b.emits, {
        added: (x) => report("info", "EMIT_ADDED", at(p, "emits"), `Can now emit ${x}.`),
        removed: (x) => report("info", "EMIT_REMOVED", at(p, "emits"), `Can no longer emit ${x}.`),
      });
      list("", a.uses_ports, b.uses_ports, {
        added: (x) =>
          report(
            "review",
            "PORT_USED",
            at(p, "uses_ports"),
            `Can now call ${x}, so data can leave the service.`,
          ),
        removed: (x) =>
          report("info", "PORT_UNUSED", at(p, "uses_ports"), `Can no longer call ${x}.`),
      });
      rest(p, a, b, [
        "access",
        "clients",
        "idempotency",
        "input",
        "output",
        "errors",
        "target",
        "writes",
        "reads",
        "emits",
        "uses_ports",
      ]);
    },
  });

  // ── Events and ports ──────────────────────────────────────────────────────────────────────────

  each("/events", before.events, after.events, {
    added: (_, p) => report("info", "EVENT_ADDED", p, "New."),
    removed: (_, p) => report("breaking", "EVENT_REMOVED", p, "Is gone."),
    both: (a, b, p) => {
      outgoing(at(p, "payload"), a.payload, b.payload);
      rest(p, a, b, ["payload"]);
    },
  });
  each("/ports", before.ports, after.ports, {
    added: (_, p) => report("info", "PORT_ADDED", p, "New."),
    removed: (_, p) => report("info", "PORT_REMOVED", p, "Removed."),
    both: (a, b, p) => {
      each(at(p, "methods"), a.methods, b.methods, {
        both: (x, y, q) => {
          text(q, x, y);
          for (const key of ["input", "output"]) {
            each(at(q, key), x[key], y[key], {
              both: (s, t, r) => {
                text(r, s, t);
                references(r, s, t);
              },
            });
          }
        },
      });
      rest(p, portValues(a), portValues(b), []);
    },
  });

  const order: Level[] = ["review", "breaking", "data", "info"];
  return changes.sort((x, y) => order.indexOf(x.level) - order.indexOf(y.level));
}

/**
 * A port to compare as a whole. Without the descriptions in its methods and what its ids belong to,
 * which are reported on their own, and without `array: false` and the like, which are the same as
 * nothing. `default: false` is a value.
 */
function portValues(port: Obj): Obj {
  const FLAGS = ["array", "nullable", "optional"];
  const value = (x: Obj) =>
    omit(x, ["description", "references", ...FLAGS.filter((key) => x[key] === false)]);
  const fields = (items: Obj) =>
    Object.fromEntries(Object.entries(items).map(([name, x]) => [name, value(x)]));
  const methods = Object.entries(port.methods as Obj).map(([name, method]) => [
    name,
    {
      ...omit(method, ["description"]),
      input: fields(method.input),
      output: fields(method.output),
    },
  ]);
  return { ...port, methods: Object.fromEntries(methods) };
}
const omit = (value: Obj, keys: string[]): Obj =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
