import assert from "node:assert/strict";
import { test } from "node:test";
import { type VardDocument, validate } from "vard-format";
import { advice } from "../src/advice.ts";
import {
  allow,
  choiceSet,
  command,
  compile,
  defineService,
  diff,
  e,
  entity,
  enumType,
  event,
  f,
  forbid,
  hasMany,
  port,
  view,
  write,
} from "../src/index.ts";

/** What every JavaScript object answers to, whatever is in it. */
const INHERITED = Object.getOwnPropertyNames(Object.prototype);
const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const PASCAL = /^[A-Z][A-Za-z0-9]*$/;
/** Names of operations and port methods, and the values of an enum. */
const CAMEL = /^[a-z][A-Za-z0-9]*$/;

/** An ordinary name of the same length, that is sorted in the same place. */
const ordinary = (name: string) => `${name.slice(0, -1)}x`;

/** A service with the names in every place where a name can stand. `snake` can stand anywhere. */
const spec = (snake: string, camel: string) => {
  const Kind = enumType("Kind", [camel, "other_kind"]);
  const Choice = choiceSet(snake, {
    options: [
      { key: snake, label: "One" },
      { key: "two", label: "Two" },
    ],
    clients: [snake, "web"],
    managed_by_roles: [snake, "boss"],
  });
  const related = (relation: string) =>
    e.exists(`row.${relation}`, snake, (x) =>
      e.and(e.notNull(x[snake]), e.eq(e.var(`${snake}.${snake}`), "a")),
    );
  /** The field has a rule of its own. */
  const Task = entity("Task", {
    fields: {
      [snake]: f.string().length(1, 20).unique(),
      title: f.string(),
      kind: f.enum(Kind).default(camel),
      count: f.int(),
      choice_id: f.choice(Choice),
    },
    indexes: [{ fields: [snake, "title"] }, { fields: ["title"] }],
    invariants: {
      [snake]: e.neq(`row.${snake}`, "a"),
      other: e.neq("row.title", "b"),
    },
    visibility: {
      row: allow.authenticated(),
      open: ["title", "kind", "count", "choice_id"],
      fields: {
        [snake]: {
          permit: [allow.role(snake), allow.where(e.eq("row.kind", camel))],
          forbid: forbid.where(e.eq(`row.${snake}`, snake)),
        },
      },
    },
  });
  /** The field is open, and the relation through a reference has the name. */
  const Line = entity("Line", {
    fields: { [`${snake}_id`]: f.ref(Task), note: f.string(), [`${snake}_no`]: f.int() },
    visibility: {
      row: { permit: [allow.role(snake), allow.where(related(snake))] },
      open: [`${snake}_id`, "note", `${snake}_no`],
    },
  });
  /** The field is open, and a command writes it. */
  const Open = entity("Open", {
    fields: { [snake]: f.string(), note: f.string() },
    visibility: { row: allow.authenticated(), open: [snake, "note"] },
  });
  /** The field is open, and nothing uses it, so it can be taken away. */
  const Spare = entity("Spare", {
    fields: { [snake]: f.string(), note: f.string() },
    visibility: { row: allow.authenticated(), open: [snake, "note"] },
  });
  /** The field is hidden, next to one that has a rule. */
  const Closed = entity("Closed", {
    fields: { [snake]: f.string(), note: f.string() },
    visibility: { row: allow.authenticated(), fields: { note: allow.role("boss") } },
  });
  /** One role may read the field, and the other may not. */
  const Ruled = entity("Ruled", {
    fields: { [snake]: f.string(), note: f.string(), depot_id: f.ref("Depot") },
    visibility: {
      row: allow.authenticated(),
      open: ["note", "depot_id"],
      fields: { [snake]: allow.role(snake) },
    },
  });
  /** There is no such field, so a total can have the name. */
  const Note = entity("Note", {
    fields: { text: f.string(), count: f.int(), depot_id: f.ref("Depot") },
    visibility: { row: allow.authenticated(), open: ["text", "count", "depot_id"] },
  });
  /** The field refers to a user, and the declared relation has the name. */
  const Depot = entity("Depot", {
    fields: { name: f.string(), owner_id: f.ref("User") },
    relations: { [snake]: hasMany(Ruled, "depot_id"), notes: hasMany(Note, "depot_id") },
    visibility: {
      row: { permit: [allow.owner("owner_id"), allow.where(related(snake))] },
      open: ["name", "owner_id"],
    },
  });
  const Happened = event("Happened", { payload: { [snake]: f.string(), other: f.int() } });
  const Mail = port("Mail", {
    methods: {
      [camel]: {
        input: { [snake]: f.string(), other: f.int() },
        output: { [snake]: f.string(), other: f.int() },
      },
      other: { input: {}, output: {} },
    },
  });
  const given = { [snake]: f.string().optional(), other: f.string() };

  return defineService({
    service: { id: snake, name: "Names", version: "1.0.0" },
    clients: {
      [snake]: { label: "One", auth: "session", actor_kind: "user", default_exposed: true },
      web: { label: "Two", auth: "session", actor_kind: "user" },
      robot: { label: "Three", auth: "api_key", actor_kind: "service" },
    },
    roles: [snake, "boss"],
    types: [Kind],
    choice_sets: [Choice],
    entities: [Task, Line, Open, Spare, Closed, Ruled, Note, Depot],
    views: [
      view(camel, {
        from: Task,
        clients: [snake, "web"],
        params: given,
        where: [e.given(`param.${snake}`, e.eq(`row.${snake}`, `param.${snake}`))],
        fields: ["id", snake, "title", "kind"],
        sort_by: [snake, "title"],
      }),
      view(`${camel}.${camel}`, {
        from: Line,
        fields: ["id", "note"],
        include: {
          [snake]: {
            fields: ["id", snake],
            where: e.neq(`row.${snake}`, snake),
          },
        },
      }),
      view("depot.list", {
        from: Depot,
        fields: ["id", "name"],
        where: related(snake),
        include: {
          [snake]: {
            fields: ["id", "note"],
            sort_by: [{ field: "note", dir: "asc" }],
            limit: 5,
          },
          notes: { fields: ["text"], totals: { [snake]: { op: "count" }, all: { op: "count" } } },
        },
      }),
      view("note.totals", {
        from: Note,
        fields: ["text"],
        totals: { [snake]: { op: "sum", field: "count" }, all: { op: "count" } },
        sort_by: [snake, "text"],
      }),
      view("line.totals", {
        from: Line,
        fields: [],
        totals: { all: { op: "sum", field: `${snake}_no` } },
      }),
      // It is always empty for the other role, and compares a word that is a field: see advice.
      view("ruled.find", {
        from: Ruled,
        params: { [snake]: f.string() },
        fields: ["id"],
        where: [e.eq(`row.${snake}`, `param.${snake}`), e.contains(snake, `param.${snake}`)],
      }),
    ],
    commands: [
      command(camel, {
        access: {
          permit: [allow.role(snake), allow.where(e.eq(`target.${snake}`, "a"))],
          forbid: forbid.where(e.eq(`target.${snake}`, `input.${snake}`)),
        },
        clients: [snake, "web"],
        input: { [snake]: f.string().default("a"), other: f.string() },
        output: given,
        target: { entity: Task, by: snake, field: snake },
        errors: { Stopped: { status: 409, when: e.eq(`target.${snake}`, `input.${snake}`) } },
        reads: [Open],
        writes: [
          write.update(Task, snake, "title"),
          write.create(Open, snake, "note"),
          write.delete(Open),
        ],
        emits: [Happened],
        uses_ports: [Mail],
      }),
      command(`${camel}.${camel}`, {
        access: allow.role("boss"),
        input: { id: f.ref(Closed), other: f.string() },
        target: { entity: Closed, by: "id" },
        // The input of this name does not exist, and the field does.
        writes: [write.update(Closed, snake, "note")],
      }),
    ],
    events: [Happened],
    ports: [Mail],
    extensions: { [snake]: { [snake]: 1 } },
  });
};

/** Every name of the list that can be the name of an operation. The others stand there as well. */
const NAMES = INHERITED.filter((name) => CAMEL.test(name));

const pair = (camel: string) => {
  const snake = "constructor";
  const rename = <T>(value: T): T =>
    JSON.parse(
      JSON.stringify(value).replaceAll(snake, ordinary(snake)).replaceAll(camel, ordinary(camel)),
    );
  return {
    rename,
    special: compile(spec(snake, camel)),
    plain: compile(spec(ordinary(snake), ordinary(camel))),
  };
};

test("the names that are tried are all that the patterns allow", () => {
  assert.deepEqual(
    INHERITED.filter((name) => SNAKE.test(name)),
    ["constructor"],
  );
  // So nothing can be said of an entity, a type, an error, an event or a port.
  assert.deepEqual(
    INHERITED.filter((name) => PASCAL.test(name)),
    [],
  );
  for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty"]) {
    assert.ok(NAMES.includes(name));
  }
});

test("a document with such a name everywhere is the same as with an ordinary name", () => {
  for (const camel of NAMES) {
    const { rename, special, plain } = pair(camel);
    assert.deepEqual(validate(special).errors, []);
    assert.deepEqual(rename(special), plain);
    assert.deepEqual(rename(validate(special)), validate(plain));
    assert.ok(advice(plain).length > 0);
    assert.deepEqual(rename(advice(special)), advice(plain));
  }
});

/** One place in a document that is changed. The path is written with ordinary names. */
type Edit = (doc: any) => void;

/** Everything that can be taken away or written differently, and each way to show a field. */
function edits(doc: VardDocument): [string, Edit][] {
  const found: [string, Edit][] = [];
  // By number, so that the same edit can be made where the names are other ones.
  const visit = (here: any, steps: number[], path: string) => {
    for (const [index, key] of Object.keys(here).entries()) {
      const place = `${path}/${key}`;
      const edit =
        (change: (parent: any, key: string) => void): Edit =>
        (target) => {
          const parent = steps.reduce((at, step) => at[Object.keys(at)[step]!], target);
          change(parent, Object.keys(parent)[index]!);
        };
      found.push([
        `${place} is removed`,
        edit((parent, name) => {
          if (Array.isArray(parent)) parent.splice(Number(name), 1);
          else delete parent[name];
        }),
      ]);
      const old = here[key];
      if (typeof old === "object" && old !== null) visit(old, [...steps, index], place);
      else {
        for (const other of ["other", "boss", "web", "title", "note", 7, !old]) {
          found.push([
            `${place} is ${other}`,
            edit((parent, name) => {
              parent[name] = other;
            }),
          ]);
        }
      }
    }
  };
  visit(doc, [], "");

  const rules = {
    everyone: { permit: [{ lit: true }], forbid: [] },
    boss: {
      permit: [{ op: "eq", left: { var: "actor.role" }, right: { lit: "boss" } }],
      forbid: [],
    },
  };
  for (const [name, { fields }] of Object.entries<any>(doc.entities)) {
    for (const index of Object.keys(fields).keys()) {
      for (const how of ["open", "hidden", "everyone", "boss", "gone", "renamed"] as const) {
        found.push([
          `field ${index} of ${name} is ${how}`,
          (target) => {
            const { fields, visibility } = target.entities[name];
            const field = Object.keys(fields)[index]!;
            visibility.open = visibility.open.filter((x: string) => x !== field);
            visibility.fields = { ...visibility.fields };
            delete visibility.fields[field];
            if (how === "open") visibility.open.push(field);
            else if (how === "everyone" || how === "boss") visibility.fields[field] = rules[how];
            else if (how !== "hidden") {
              if (how === "renamed") {
                fields.renamed = fields[field];
                visibility.open.push("renamed");
              }
              delete fields[field];
            }
          },
        ]);
      }
    }
  }
  return found;
}

test("every change says the same with such a name as with an ordinary one", () => {
  for (const camel of NAMES) {
    const { rename, special, plain } = pair(camel);
    const codes = new Set<string>();
    let count = 0;
    for (const [what, edit] of edits(plain)) {
      // The other names only stand in some places, and the rest is the same as for constructor.
      if (camel !== "constructor" && !what.includes(ordinary(camel))) continue;
      const [a, b] = [structuredClone(special), structuredClone(plain)];
      edit(a);
      edit(b);
      if (!validate(b).valid) continue;
      assert.deepEqual(rename(a), b, what);
      assert.ok(validate(a).valid, what);
      count++;
      const [there, back] = [diff(plain, b), diff(b, plain)];
      for (const change of [...there, ...back]) codes.add(`${change.level} ${change.code}`);
      assert.deepEqual(rename(diff(special, a)), there, `${camel}: ${what}`);
      assert.deepEqual(rename(diff(a, special)), back, `${camel}: undone: ${what}`);
      assert.deepEqual(rename(advice(a)), advice(b), `${camel}: advice: ${what}`);
    }
    assert.ok(count > (camel === "constructor" ? 400 : 50), `only ${count} edits were valid`);
    if (camel !== "constructor") continue;
    for (const code of [
      "ACCESS_WIDENED",
      "ACCESS_NARROWED",
      "FIELD_OPENED",
      "WRITE_ADDED",
      "READ_ADDED",
    ]) {
      assert.ok(
        [...codes].some((c) => c.endsWith(code)),
        `${code} never came`,
      );
    }
  }
});

test("opening a hidden field named constructor is for a person to approve", () => {
  const hidden = compile(spec("constructor", "constructor"));
  const shown = (edit: (visibility: any) => void) => {
    const doc = structuredClone(hidden) as any;
    edit(doc.entities.Closed.visibility);
    assert.deepEqual(validate(doc).errors, []);
    return doc as VardDocument;
  };
  const open = shown((v) => v.open.push("constructor"));
  const rule = shown((v) => {
    v.fields.constructor = { permit: [{ lit: true }], forbid: [] };
  });
  const said = (a: VardDocument, b: VardDocument) =>
    diff(a, b).map((c) => `${c.level} ${c.code} ${c.path} ${c.message}`);
  const at = "/entities/Closed/visibility";
  assert.deepEqual(said(hidden, open), [
    `review ACCESS_WIDENED ${at}/open "constructor" was hidden, and is now open.`,
  ]);
  assert.deepEqual(said(hidden, rule), [
    `review ACCESS_WIDENED ${at}/fields/constructor "constructor" was hidden, and now has a rule of its own.`,
  ]);
  assert.deepEqual(said(open, hidden), [
    `info ACCESS_NARROWED ${at}/open "constructor" was open, and is now hidden.`,
  ]);
});

test("a name that is not valid reaches the validator, and changes no object", () => {
  const before = [Object, Object.prototype].map((x) => Object.getOwnPropertyNames(x));
  for (const name of ["__proto__", "constructor", "toString"]) {
    const Thing = entity(name, {
      fields: { title: f.string(), ["__proto__"]: f.string() },
      visibility: { row: allow.authenticated() },
    });
    const Make = command("make", {
      access: allow.authenticated(),
      writes: [write.create(name, "title"), write.update(name, "title")],
    });
    const doc = compile(
      defineService({
        service: { id: "names", name: "Names", version: "1.0.0" },
        clients: { web: { label: "Web", auth: "session", actor_kind: "user" } },
        roles: ["boss"],
        entities: [Thing],
        views: [],
        commands: [Make],
      }),
    );
    assert.ok(Object.hasOwn(doc.entities, name), name);
    assert.ok(Object.hasOwn((doc.entities as any)[name].fields, "__proto__"));
    const { writes } = (doc.commands as any).make;
    assert.deepEqual(Object.entries(writes), [[name, { create: ["title"], update: ["title"] }]]);
    const { errors } = validate(doc);
    assert.ok(
      errors.some((d) => d.path === `/entities/${name}`),
      JSON.stringify(errors),
    );
  }
  assert.deepEqual(
    [Object, Object.prototype].map((x) => Object.getOwnPropertyNames(x)),
    before,
  );
});

test("a key named __proto__ under extensions follows along", () => {
  const service = spec("constructor", "constructor");
  const tool = JSON.parse('{ "__proto__": { "a": 1 }, "constructor": 2, "toString": 3 }');
  const doc = compile({ ...service, extensions: { tool } });
  assert.deepEqual(validate(doc).errors, []);
  assert.equal(
    JSON.stringify(doc.extensions),
    '{"tool":{"__proto__":{"a":1},"constructor":2,"toString":3}}',
  );
});
