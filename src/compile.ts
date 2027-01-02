import type { VardDocument } from "vard-format";
import {
  type EntityInput,
  entity,
  type Fields,
  type IncludeInput,
  type Named,
  type ServiceInput,
  type Write,
} from "./builders.ts";
import { type Condition, e } from "./conditions.ts";
import { type Field, f } from "./fields.ts";
import { allow, toPolicy } from "./policy.ts";
import { forgetDefined, isDefined, LISTS, originOf, refName } from "./refs.ts";

/** Used when the service has no User of its own. */
const DEFAULT_USER = entity("User", {
  track_creator: false,
  fields: { name: f.string().length(1, 120), email: f.email().unique() },
  visibility: {
    row: allow.authenticated(),
    open: ["name"],
    fields: { email: allow.self() },
  },
});

forgetDefined(DEFAULT_USER);

/** Keys that only have a meaning on an entity field. */
const STORAGE_KEYS = ["unique", "on_delete"];
/** What a stored list cannot be, and how it was written. */
const LIST_CANNOT: [string, string][] = [
  ["choice_set", "a list of f.choice()"],
  ["nullable", ".nullable()"],
  ["default", "given a .default()"],
];

function toField(field: Field, where: string, stored: boolean): Record<string, unknown> {
  if (field?.__kind !== "field") throw new Error(`${where} must be a field, such as f.string().`);
  const { target, ...data } = field.data;
  if (stored) {
    if (data.optional) {
      throw new Error(`${where} is stored and cannot be .optional(). Use .nullable().`);
    }
    if (data.array) {
      const why =
        target !== undefined ? "a list of f.ref()" : LIST_CANNOT.find(([k]) => k in data)?.[1];
      if (why) {
        throw new Error(
          `${where} is a stored list, and cannot be ${why}. A stored list is never null, and starts empty. If that does not fit, use an entity of its own, with one row for each value.`,
        );
      }
    }
    return target === undefined ? data : { ...data, references: target };
  }
  for (const key of STORAGE_KEYS) delete data[key];
  return target === undefined ? data : { ...data, references: target };
}

const mapValues = <T, R>(items: Record<string, T> | undefined, fn: (item: T, key: string) => R) =>
  Object.fromEntries(Object.entries(items ?? {}).map(([key, item]) => [key, fn(item, key)]));

const toFields = (fields: Fields | undefined, where: string, stored = false) =>
  mapValues(fields, (field, name) => toField(field, `${where}.${name}`, stored));

const toWhere = (where: Condition | readonly Condition[] | undefined): { where?: Condition } => {
  const list = where === undefined ? [] : [where].flat();
  return list.length === 0 ? {} : { where: e.and(...list) };
};

function toInclude({ where, include, ...rest }: IncludeInput): Record<string, unknown> {
  return {
    ...rest,
    ...toWhere(where),
    ...(include ? { include: mapValues(include, toInclude) } : {}),
  };
}

function toWrites(writes: readonly Write[], where: string): Record<string, unknown> {
  // A Map, since a name such as "__proto__" would change an object, and not be a key in it.
  const out = new Map<string, Map<string, unknown>>();
  for (const { entity, ...change } of writes) {
    const merged = out.get(entity) ?? new Map<string, unknown>();
    out.set(entity, merged);
    for (const [key, value] of Object.entries(change)) {
      if (merged.has(key)) throw new Error(`${where} has write.${key}() on ${entity} twice.`);
      merged.set(key, value);
    }
  }
  return mapValues(Object.fromEntries(out), (change) => Object.fromEntries(change));
}

/**
 * Unknown keys follow along into the document on purpose: vard-format then rejects them, so a
 * misspelled access rule can never be dropped without a word.
 */
function toEntity(def: EntityInput, where: string): Record<string, unknown> {
  const { fields, relations, visibility, ...rest } = def;
  const { row, open, fields: rules, ...unknown } = visibility ?? {};
  return {
    ...rest,
    fields: toFields(fields, where, true),
    ...(relations
      ? {
          relations: mapValues(relations, ({ target, ...r }, name) => ({
            target: refName(target, `${where}.relations.${name}`),
            ...r,
          })),
        }
      : {}),
    visibility: {
      ...unknown,
      row: toPolicy(row, "row", `${where}.visibility.row`),
      open: open ?? [],
      ...(rules
        ? {
            fields: mapValues(rules, (rule, name) =>
              toPolicy(rule!, "row", `${where}.visibility.fields.${name}`),
            ),
          }
        : {}),
    },
  };
}

/** The kinds of definition that something else can use: a field, a view or a command. */
const USED = ["entity", "enum", "choice_set", "event", "port"] as const;
type Listed = (typeof USED)[number];

/** The keys that the language knows. Any other key follows along, and the validator refuses it. */
const KEYS = {
  defineService: [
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
  ],
  entity: [
    "description",
    "track_creator",
    "fields",
    "relations",
    "indexes",
    "invariants",
    "visibility",
  ],
  view: [
    "description",
    "from",
    "clients",
    "params",
    "where",
    "fields",
    "totals",
    "include",
    "sort_by",
    "count",
    "default_limit",
    "max_limit",
  ],
  command: [
    "description",
    "access",
    "clients",
    "idempotency",
    "input",
    "output",
    "errors",
    "target",
    "reads",
    "writes",
    "emits",
    "uses_ports",
  ],
};

/** The number of letters that must be changed, added or removed to get from one word to the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length]!;
}

/** What a value is, in words, when it cannot be in a document. */
function describe(value: unknown): string {
  const made = value as { __kind?: unknown; __rule?: unknown; name?: unknown } | null;
  if (typeof made?.__rule === "string") return "an allow.* or forbid.* rule";
  if (made?.__kind === "field") return "a field, such as f.string()";
  if (typeof made?.__kind === "string") return `the ${made.__kind} "${String(made.name)}"`;
  if (typeof value === "function") return "a function";
  return String(value);
}
const isJson = (value: unknown): boolean => {
  try {
    toJson(value);
    return true;
  } catch {
    return false;
  }
};

/**
 * Mistakes that the language can explain better than the validator, all of them in one go:
 * a field that is undefined, and an object that is used without being listed in defineService.
 * The document would only hold its name, and the validator could only say that nothing has it.
 */
function findMistakes(service: ServiceInput): string[] {
  const input = service as Record<string, any>;
  const listed = (kind: Listed): any[] => {
    const items = input[LISTS[kind]];
    return Array.isArray(items) ? items.filter((item) => item?.__kind === kind) : [];
  };
  // A list that is written as something else makes every check below say the wrong thing.
  const notLists: string[] = [];
  for (const key of Object.values(LISTS)) {
    const items = input[key];
    if (Array.isArray(items) || (items === undefined && key !== "entities")) continue;
    const names =
      typeof items === "object" && items !== null ? Object.keys(items).join(", ") : "...";
    notLists.push(
      items === undefined
        ? `defineService has no ${key}. It is a list: ${key}: [...].`
        : `${key} of defineService is a list, and got something else. Write ${key}: [${names}].`,
    );
  }
  if (notLists.length > 0) return notLists;

  const other: string[] = [];
  /**
   * An unknown key with a plain value follows along, and the validator names it. One that holds
   * a rule, a field or a definition cannot be written in a document, so it is named here.
   */
  const unknownKeys = (def: unknown, kind: keyof typeof KEYS, where: string) => {
    if (typeof def !== "object" || def === null) return;
    for (const [key, value] of Object.entries(def)) {
      if (KEYS[kind].includes(key) || value === undefined || isJson(value)) continue;
      const near = KEYS[kind].find((known) => distance(known, key) <= 2);
      const hint =
        kind === "view" && key === "access"
          ? " A view has no access rule: who may read is said in the visibility of the entity."
          : near
            ? ` Did you mean "${near}"?`
            : ` The keys are: ${KEYS[kind].join(", ")}.`;
      other.push(`${where} has the unknown key "${key}".${hint}`);
    }
  };
  unknownKeys(input, "defineService", "defineService");

  const undefinedFields: string[] = [];
  const unlisted = new Map<object, Set<string>>();
  /** `ref` is what the user gave: an object, or a name that the validator looks up. */
  const use = (ref: unknown, user: string) => {
    const kind = (ref as { __kind?: unknown } | null)?.__kind as Listed;
    const name = (ref as { name?: unknown } | null)?.name;
    if (typeof ref !== "object" || ref === null || !USED.includes(kind)) return;
    if (listed(kind).some((item) => item.name === name)) return;
    unlisted.set(ref, (unlisted.get(ref) ?? new Set()).add(user));
  };
  const fields = (items: unknown, where: string, user: string) => {
    if (typeof items !== "object" || items === null) return;
    for (const [name, field] of Object.entries(items)) {
      if (field === undefined) undefinedFields.push(`${where}.${name}`);
      else use(originOf(field), user);
    }
  };
  const each = (items: unknown, fn: (item: any, key: string) => void) => {
    if (typeof items !== "object" || items === null) return;
    for (const [key, item] of Object.entries(items)) if (item) fn(item, key);
  };

  for (const { name, def } of listed("entity")) {
    unknownKeys(def, "entity", name);
    fields(def?.fields, name, name);
    each(def?.relations, (relation) => use(relation.target, name));
  }
  for (const { name, def } of Array.isArray(input.views) ? input.views : []) {
    if (!def) continue;
    unknownKeys(def, "view", name);
    use(def.from, name);
    fields(def.params, `${name}.params`, name);
  }
  for (const { name, def } of Array.isArray(input.commands) ? input.commands : []) {
    if (!def) continue;
    unknownKeys(def, "command", name);
    fields(def.input, `${name}.input`, name);
    fields(def.output, `${name}.output`, name);
    if (typeof def.target === "object" && def.target !== null && def.target.entity === undefined) {
      other.push(
        `${name}.target has no entity. Write target: { entity: <the entity>, by: "<the input that finds the row>" }.`,
      );
    }
    use(def.target?.entity, name);
    for (const key of ["reads", "writes", "emits", "uses_ports"]) {
      if (def[key] === undefined || Array.isArray(def[key])) continue;
      const example = key === "writes" ? "write.update(...)" : "...";
      other.push(`${name}.${key} is a list, and got something else. Write ${key}: [${example}].`);
    }
    for (const key of ["reads", "emits", "uses_ports"]) {
      if (Array.isArray(def[key])) each(def[key], (ref) => use(ref, name));
    }
    if (Array.isArray(def.writes)) each(def.writes, (change) => use(originOf(change), name));
  }
  for (const { name, def } of listed("event")) fields(def?.payload, name, name);
  for (const { name, def } of listed("port")) {
    each(def?.methods, (method, key) => {
      fields(method.input, `${name}.${key}.input`, name);
      fields(method.output, `${name}.${key}.output`, name);
    });
  }

  return [
    ...other,
    ...undefinedFields.map(
      (where) =>
        `${where} is undefined. A field it was taken from may have been renamed or removed.`,
    ),
    ...[...unlisted].map(([ref, users]) => {
      const { name, __kind } = ref as { name: string; __kind: Listed };
      const by = [...users].join(", ");
      return `"${name}" is used by ${by}, and is not in ${LISTS[__kind]} of defineService.`;
    }),
  ];
}

/**
 * Turns the spec into a vard/1 document. It is not validated here, see build(). Several mistakes
 * in the spec are thrown as one error, with a line for each.
 */
export function compile(service: ServiceInput): VardDocument {
  const mistakes = findMistakes(service);
  if (mistakes.length > 0) throw new Error(mistakes.join("\n"));

  const {
    service: info,
    clients,
    roles,
    types,
    choice_sets,
    entities,
    views,
    commands,
    events,
    ports,
    extensions,
    ...unknown
  } = service;

  const exposed: string[] = [];
  const clientDefs = mapValues(clients, ({ default_exposed, ...client }, name) => {
    // Only "user" gets through. A kind that is missing or does not exist is not known to be people.
    if (default_exposed && client.actor_kind !== "user") {
      const known = ["service", "agent", "anonymous"].includes(client.actor_kind);
      throw new Error(
        known
          ? `Client "${name}" is not used by people and cannot have default_exposed. List it on each view and command it may use.`
          : `Client "${name}" cannot have default_exposed: its actor_kind is ${client.actor_kind === undefined ? "missing" : JSON.stringify(client.actor_kind)}, and only "user" can have it. The kinds are: user, service, agent, anonymous.`,
      );
    }
    if (default_exposed) exposed.push(name);
    return client;
  });

  const section = <D extends Named<string> & { def: any }>(
    items: readonly D[] | undefined,
    kind: D["__kind"],
    build: (def: D["def"], where: string) => unknown,
  ): Record<string, unknown> => {
    const out = new Map<string, unknown>();
    for (const item of items ?? []) {
      if (item?.__kind !== kind) throw new Error(`Expected only definitions of kind ${kind} here.`);
      if (out.has(item.name)) throw new Error(`The ${kind} "${item.name}" is there twice.`);
      out.set(item.name, build(item.def, item.name));
    }
    return Object.fromEntries(out);
  };
  const names = (refs: readonly ({ name: string } | string)[] | undefined, where: string) =>
    (refs ?? []).map((ref) => refName(ref, where));
  const optional = (key: string, value: Record<string, unknown>) =>
    Object.keys(value).length > 0 ? { [key]: value } : {};

  const allEntities = entities.some((x) => x?.name === "User")
    ? entities
    : [DEFAULT_USER, ...entities];

  return toJson({
    ...unknown,
    format: "vard/1",
    service: info,
    clients: clientDefs,
    roles,
    ...optional(
      "types",
      section(types, "enum", (def) => def),
    ),
    ...optional(
      "choice_sets",
      section(choice_sets, "choice_set", (def) => ({ ...def, clients: def.clients ?? exposed })),
    ),
    entities: section(allEntities, "entity", toEntity),
    views: section(views, "view", ({ from, params, where, include, ...rest }, name) => ({
      ...rest,
      from: refName(from, `${name}.from`),
      clients: rest.clients ?? exposed,
      ...(params ? { params: toFields(params, `${name}.params`) } : {}),
      ...toWhere(where),
      ...(include ? { include: mapValues(include, toInclude) } : {}),
    })),
    commands: section(commands, "command", (def, name) => {
      const { access, input, output, target, reads, writes, emits, uses_ports, ...rest } = def;
      return {
        ...rest,
        access: toPolicy(access, "target", `${name}.access`),
        clients: rest.clients ?? exposed,
        idempotency: rest.idempotency ?? "optional",
        input: toFields(input, `${name}.input`),
        output: toFields(output, `${name}.output`),
        errors: rest.errors ?? {},
        ...(target
          ? { target: { ...target, entity: refName(target.entity, `${name}.target`) } }
          : {}),
        reads: names(reads, `${name}.reads`),
        writes: toWrites(writes ?? [], name),
        emits: names(emits, `${name}.emits`),
        ...(uses_ports ? { uses_ports: names(uses_ports, `${name}.uses_ports`) } : {}),
      };
    }),
    ...optional(
      "events",
      section(events, "event", ({ payload, ...rest }, name) => ({
        ...rest,
        payload: toFields(payload, name),
      })),
    ),
    ...optional(
      "ports",
      section(ports, "port", ({ methods, ...rest }, name) => ({
        ...rest,
        methods: mapValues(methods as Record<string, any>, ({ input, output, ...m }, method) => ({
          ...m,
          input: toFields(input, `${name}.${method}.input`),
          output: toFields(output, `${name}.${method}.output`),
        })),
      })),
    ),
    ...(extensions ? { extensions } : {}),
  }) as VardDocument;
}

/** A copy with only what JSON can hold. JSON.stringify would drop or change the rest silently. */
function toJson(value: unknown, path = ""): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (Array.isArray(value)) return value.map((v, i) => toJson(v, `${path}/${i}`));
  // A definition is known by being one, not by its keys: a tool may keep { __kind, def } of its
  // own under extensions.
  const made = value as { __rule?: unknown; condition?: unknown };
  const ofLanguage =
    typeof value === "object" &&
    ((typeof made.__rule === "string" && typeof made.condition === "function") || isDefined(value));
  if (
    !ofLanguage &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([key, v]) => [key, toJson(v, `${path}/${key}`)]),
    );
  }
  throw new Error(
    `${path || "/"} has a value that cannot be written as JSON: ${describe(value)}. Only texts, numbers, true, false, null, lists and plain objects can be in a document.`,
  );
}
