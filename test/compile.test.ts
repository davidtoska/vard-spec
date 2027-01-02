import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "vard-format";
import caseworkApp from "vard-format/conformance/apps/casework/app.json" with { type: "json" };
import plannerApp from "vard-format/conformance/apps/planner/app.json" with { type: "json" };
import staffApp from "vard-format/conformance/apps/staff/app.json" with { type: "json" };
import {
  allow,
  type CommandInput,
  choiceSet,
  command,
  compile,
  defineService,
  e,
  entity,
  enumType,
  event,
  type Field,
  f,
  forbid,
  hasMany,
  type IncludeInput,
  port,
  type ServiceInput,
  view,
  write,
} from "../src/index.ts";
import casework from "./apps/casework.ts";
import planner from "./apps/planner.ts";
import staff from "./apps/staff.ts";

test("the apps of the standard come out exactly as they are written there", () => {
  assert.deepEqual(compile(staff), staffApp);
  assert.deepEqual(compile(casework), caseworkApp);
  assert.deepEqual(compile(planner), plannerApp);
});

const Note = entity("Note", {
  fields: { text: f.string() },
  visibility: { row: allow.owner(), open: ["text"] },
});
const service = (change: Partial<ServiceInput> = {}): ServiceInput =>
  defineService({
    service: { id: "notes", name: "Notes", version: "1.0.0" },
    clients: {
      web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
      bot: { label: "Bot", auth: "api_key", actor_kind: "agent" },
    },
    roles: ["member"],
    entities: [Note],
    views: [view("note.list", { from: Note, fields: ["text"] })],
    commands: [],
    ...change,
  });
const errorsOf = (input: ServiceInput) => validate(compile(input)).errors.map((x) => x.code);

test("a service without a User gets a simple one", () => {
  const doc = compile(service());
  assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] });
  assert.deepEqual(doc.entities.User.visibility.open, ["name"]);
});

test("left out clients means people only", () => {
  assert.deepEqual(compile(service()).views["note.list"].clients, ["web"]);
  const clients = {
    bot: { label: "Bot", auth: "api_key", actor_kind: "agent", default_exposed: true },
  } as const;
  assert.throws(() => compile(service({ clients })), /cannot have default_exposed/);
});

test("a misspelled key is an error, wherever it is", () => {
  const wrong: Partial<ServiceInput>[] = [
    { entites: [] } as any,
    { views: [view("note.list", { from: Note, fields: ["text"], acces: 1 } as any)] },
    {
      views: [
        view("note.list", {
          from: Note,
          fields: ["text"],
          include: { created_by: { fields: ["name"], wher: 1 } },
        } as any),
      ],
    },
    { commands: [command("note.add", { access: allow.authenticated(), wrties: [] } as any)] },
    {
      entities: [
        entity("Note", { ...Note.def, visibility: { ...Note.def.visibility, feilds: {} } } as any),
      ],
    },
    { entities: [entity("Note", { ...Note.def, visibilty: {} } as any)] },
  ];
  for (const change of wrong) assert.deepEqual(errorsOf(service(change)), ["UNKNOWN_KEY"]);
});

test("mistakes in the spec are explained", () => {
  const policy = (row: any) =>
    service({ entities: [entity("Note", { ...Note.def, visibility: { row } })] });
  assert.throws(() => compile(policy(e.eq("actor.role", "x"))), /Wrap it in allow\.where/);
  assert.throws(() => compile(policy({ permit: forbid.self() })), /Move it to forbid/);
  assert.throws(() => compile(policy({ forbid: allow.self() })), /Use forbid/);
  assert.throws(() => compile(policy({ allow: [] })), /unknown key "allow"/);
  assert.throws(() => compile(policy(undefined)), /needs a rule/);
  assert.throws(() => allow.any(forbid.self() as any), /cannot be inside/);
  assert.throws(() => allow.role(), /at least one/);
  assert.throws(() => e.eq("row.text", null as any), /isNull/);
  assert.throws(() => e.exists("photos", "p", () => e.always()), /row\.photos/);
  assert.throws(() => f.ref(undefined as any), /undefined/);
  const optional = entity("Note", {
    fields: { text: f.string().optional() },
    visibility: { row: allow.public() },
  });
  assert.throws(() => compile(service({ entities: [optional] })), /Use \.nullable/);
  assert.throws(() => compile(service({ entities: [Note, Note] })), /twice/);
  const twice = command("note.edit", {
    access: allow.public(),
    writes: [write.update(Note, "text"), write.update(Note, "text")],
  });
  assert.throws(() => compile(service({ commands: [twice] })), /twice/);
  assert.throws(
    () => compile(service({ extensions: { x: new Date() } })),
    /cannot be written as JSON/,
  );
});

test("an object that is used but not listed is reported before the validator", () => {
  const Kind = enumType("Kind", ["a"]);
  const Folder = entity("Folder", {
    fields: { name: f.string() },
    relations: { notes: hasMany(Note, "folder_id") },
    visibility: { row: allow.authenticated() },
  });
  const Filed = entity("Filed", {
    // The copy made by .nullable() still knows where it came from.
    fields: { folder_id: f.ref(Folder).nullable(), kind: f.enum(Kind) },
    visibility: { row: allow.authenticated() },
  });
  const Moved = event("Moved", { payload: { folder_id: f.ref(Folder) } });
  const move = command("note.move", {
    access: allow.authenticated(),
    input: { folder_id: Filed.fields.folder_id },
    reads: [Folder],
    emits: [Moved],
  });
  const message = (input: ServiceInput) => {
    try {
      compile(input);
    } catch (err) {
      return (err as Error).message.split("\n");
    }
    return [];
  };
  assert.deepEqual(message(service({ entities: [Note, Filed], commands: [move] })), [
    '"Folder" is used by Filed, note.move, and is not in entities of defineService.',
    '"Kind" is used by Filed, and is not in types of defineService.',
    '"Moved" is used by note.move, and is not in events of defineService.',
  ]);
  // What is not listed is not read, so Note in the relation of Folder is not missed.
  assert.deepEqual(
    message(service({ entities: [Folder], views: [], types: [Kind], events: [Moved] })),
    ['"Note" is used by Folder, and is not in entities of defineService.'],
  );
  const all = { entities: [Note, Folder, Filed], types: [Kind], events: [Moved], commands: [move] };
  assert.deepEqual(message(service(all)), []);

  // A name as text is looked up by the validator, as before.
  const byName = command("note.file", { access: allow.authenticated(), reads: ["Folder"] });
  assert.deepEqual(errorsOf(service({ commands: [byName] })), ["UNKNOWN_ENTITY"]);
  // A User of your own that is not listed would be replaced by the simple one without a word.
  const User = entity("User", { fields: {}, visibility: { row: allow.self() } });
  const Pet = entity("Pet", {
    fields: { owner_id: f.ref(User) },
    visibility: { row: allow.authenticated() },
  });
  assert.deepEqual(message(service({ entities: [Note, Pet] })), [
    '"User" is used by Pet, and is not in entities of defineService.',
  ]);
});

test("every field that is undefined is named in one error", () => {
  const old = Note.fields as any;
  const broken = service({
    entities: [
      Note,
      entity("Draft", { fields: { text: old.body }, visibility: { row: allow.owner() } }),
    ],
    views: [view("note.find", { from: Note, params: { text: old.body }, fields: ["text"] })],
    commands: [
      command("note.add", { access: allow.authenticated(), input: { text: old.body } }),
      command("note.show", { access: allow.authenticated(), output: { text: old.body } }),
    ],
    events: [event("NoteAdded", { payload: { text: old.body } })],
  });
  assert.throws(
    () => compile(broken),
    (err: Error) => {
      assert.deepEqual(
        err.message
          .split("\n")
          .map((line) => line.replace(/ is undefined\. .*(renamed or removed)\.$/, ": $1")),
        [
          "Draft.text: renamed or removed",
          "note.find.params.text: renamed or removed",
          "note.add.input.text: renamed or removed",
          "note.show.output.text: renamed or removed",
          "NoteAdded.text: renamed or removed",
        ],
      );
      return true;
    },
  );
  // Something else that is not a field is explained as before.
  const wrong = command("note.add", { access: allow.authenticated(), input: { text: "x" as any } });
  assert.throws(
    () => compile(service({ commands: [wrong] })),
    /must be a field, such as f\.string/,
  );
});

test("forbid.owner() does not forbid everyone on a row without a creator", () => {
  const own = { op: "eq", left: { var: "row.created_by_id" }, right: { var: "actor.id" } };
  const filled = { op: "not", arg: { op: "is_null", arg: { var: "row.created_by_id" } } };
  const rule = (row: any) =>
    service({ entities: [entity("Note", { ...Note.def, visibility: { row, open: ["text"] } })] });
  const doc = compile(rule({ permit: allow.authenticated(), forbid: forbid.owner() }));
  assert.deepEqual(doc.entities.Note.visibility.row.forbid, [{ op: "and", args: [filled, own] }]);
  assert.deepEqual(validate(doc).warnings, []);
  // allow.owner() is as before: an unknown permit does not permit.
  assert.deepEqual(compile(rule(allow.owner())).entities.Note.visibility.row.permit, [own]);

  // Another field is compared as it is. If it can be null, the standard warns.
  const Loan = entity("Loan", {
    fields: { holder_id: f.ref("User").nullable() },
    visibility: {
      row: { permit: allow.authenticated(), forbid: forbid.owner("holder_id") },
    },
  });
  const loans = compile(service({ entities: [Note, Loan] }));
  assert.deepEqual(loans.entities.Loan.visibility.row.forbid, [
    { op: "eq", left: { var: "row.holder_id" }, right: { var: "actor.id" } },
  ]);
  assert.deepEqual(
    validate(loans).warnings.map((w) => w.code),
    ["NULLABLE_IN_FORBID"],
  );
});

test("a text that looks like a variable can still be a value", () => {
  assert.deepEqual(e.eq("row.text", e.lit("row.text")), {
    op: "eq",
    left: { var: "row.text" },
    right: { lit: "row.text" },
  });
});

test("a text that is written as a path, and is not a variable, is refused", () => {
  // Through a relation. Before, it became a fixed text, and a forbid with it stopped nobody.
  assert.throws(
    () => e.eq("target.company.status", "input.name"),
    (err: Error) =>
      err.message.startsWith('"target.company.status" is not a variable: a variable has one dot') &&
      err.message.includes("It would be taken as a fixed text") &&
      err.message.includes(
        'e.exists("target.company", "company", (company) => e.eq(company.status, ...))',
      ) &&
      err.message.endsWith('write e.lit("target.company.status").'),
  );
  assert.throws(() => e.neq("row.depot.code", "row.text"), /e\.exists\("row\.depot", "depot"/);
  assert.throws(() => e.contains("row.company.name", "param.q"), /is not a variable/);
  assert.throws(() => e.isNull("target.shipment.route_id"), /e\.exists\("target\.shipment"/);
  assert.throws(() => e.eq("row.a.b.c", 1), /e\.exists\("row\.a\.b", "b", \(b\) => e\.eq\(b\.c/);
  assert.throws(() => e.given("param.a.b", e.always()), /"param\.a\.b" is not a variable/);
  assert.doesNotMatch(
    (() => {
      try {
        e.eq("input.a.b", 1);
      } catch (err) {
        return (err as Error).message;
      }
      return "";
    })(),
    /e\.exists/,
    "only row, target and an alias have related rows",
  );

  // Nearly a root.
  assert.throws(
    () => e.contains("row.number", "params.search"),
    /"params\.search" is not a variable: it starts with "params".* Did you mean "param\.search"\?.*e\.lit\("params\.search"\)/,
  );
  assert.throws(() => e.contains("rows.number", "param.search"), /Did you mean "row\.number"\?/);
  assert.throws(() => e.eq("Row.number", 1), /Did you mean "row\.number"\?/);
  assert.throws(() => e.in("inputs.ids", ["a"]), /Did you mean "input\.ids"\?/);
  assert.throws(
    () => e.eq("target.name", "user.name"),
    /"user\.name" is not a variable.*The caller is "actor": actor\.id, actor\.role and actor\.kind/,
  );

  // The alias of an exists, written as text inside it.
  assert.throws(
    () => e.exists("row.depot", "d", () => e.eq("d.code", "OSL")),
    /"d\.code" is written as a text inside e\.exists\(\.\.\., "d", \.\.\.\).*\(d\) => \.\.\. d\.code.*e\.var\("d\.code"\)/,
  );
  assert.throws(
    () => e.exists("row.depot", "d", () => e.eq("d.region.name", "x")),
    /e\.exists\("d\.region", "region"/,
  );
  // A field of a related row of a related row is undefined.
  assert.throws(
    () => e.exists("row.depot", "d", (d) => e.eq(d.region.name, "x")),
    /got undefined.*an e\.exists inside the first one/,
  );
  assert.throws(() => (e.exists as any)("row.depot"), /takes three values/);
  assert.throws(() => (e.exists as any)("row.depot", "d", e.always()), /takes three values/);
});

test("a text with a dot that is not written as a variable is a value, as before", () => {
  const values = [
    "a.b",
    "1.2.3",
    "me@example.com",
    "www.example.com",
    "report.final.pdf",
    "d.code",
    "row.",
    "row. x",
    "the row.status field",
    "users.name",
    "rowing.team",
  ];
  for (const value of values) {
    assert.deepEqual(e.eq("row.text", value), {
      op: "eq",
      left: { var: "row.text" },
      right: { lit: value },
    });
  }
  // The alias is only known while its exists is written.
  e.exists("row.depot", "d", (d) => e.eq(d.code, "OSL"));
  assert.deepEqual(e.isNull("d.code"), { op: "is_null", arg: { lit: "d.code" } });
  // The one who means the text says so, and a name that is built in code can be a variable.
  assert.deepEqual(e.eq(e.lit("row.depot.code"), e.lit("params.q")), {
    op: "eq",
    left: { lit: "row.depot.code" },
    right: { lit: "params.q" },
  });
  assert.deepEqual(
    e.exists("row.depot", "d", () => e.eq(e.var("d.code"), e.lit("d.code"))),
    {
      op: "exists",
      root: "row",
      relation: "depot",
      alias: "d",
      where: { op: "eq", left: { var: "d.code" }, right: { lit: "d.code" } },
    },
  );
  assert.deepEqual(e.in("row.text", e.lit(["row.a.b", "params.q"])), {
    op: "in",
    left: { var: "row.text" },
    right: { lit: ["row.a.b", "params.q"] },
  });
});

test("a list holds values, and a text that starts as a variable is refused in it", () => {
  // Words that are only nearly a root are values: a variable is never possible in a list.
  const values = ["user.created", "rows.csv", "params.q", "Row.number", "a.b", "row", "row.", 1];
  assert.deepEqual(e.in("row.kind", values), {
    op: "in",
    left: { var: "row.kind" },
    right: { lit: values },
  });
  assert.throws(
    () => e.in("actor.id", ["row.owner_id", "row.helper_id"]),
    /^Error: "row\.owner_id" is in a list, and a list holds fixed values, never variables\..*e\.or\(.*wrap the whole list: e\.lit\(\[\.\.\.\]\)\.$/,
  );
  for (const root of ["row", "target", "actor", "input", "param", "request"]) {
    assert.throws(() => e.in("row.kind", ["open", `${root}.x`]), /holds fixed values/);
  }
  assert.throws(() => e.in("row.kind", ["row.a.b"]), /"row\.a\.b" is in a list/);
  // An alias is known while its exists is written, and only then.
  assert.throws(
    () => e.exists("row.depot", "d", (d) => e.in(d.kind, ["d.code"])),
    /"d\.code" is in a list/,
  );
  assert.doesNotThrow(() => e.in("row.kind", ["d.code"]));
  assert.deepEqual(e.in("actor.id", e.lit(["row.owner_id"])), {
    op: "in",
    left: { var: "actor.id" },
    right: { lit: ["row.owner_id"] },
  });
  assert.throws(
    () => e.eq("row.kind", "user.created"),
    /is not a variable.*e\.lit\("user\.created"\)/,
  );
  for (const text of ["USER.name", "User.name"]) {
    assert.throws(
      () => e.eq("row.kind", text),
      /is not a variable: it starts with "U(SER|ser)".*The caller is "actor": actor\.id/,
    );
  }
  assert.throws(() => e.eq("actors.id", 1), /Did you mean "actor\.id"\?/);
});

test("a value of the wrong shape is named in the words of the language", () => {
  const policy = (visibility: any) =>
    service({ entities: [entity("Note", { ...Note.def, visibility })] });
  assert.throws(
    () => compile(policy({ row: [allow.owner(), allow.role("member")] })),
    /^Error: Note\.visibility\.row is a list, and one rule goes here\. Put the list inside permit: \{ permit: \[a, b\] \}, or write allow\.any\(a, b\)\.$/,
  );
  assert.throws(
    () => compile(policy({ row: allow.owner(), fields: { text: [allow.owner()] } })),
    /Note\.visibility\.fields\.text is a list/,
  );
  assert.throws(
    () => f.enum(["a", "b"] as any),
    /takes an enum, not a list of values.*enumType\("Kind", \["a", "b"\]\).*types of defineService/,
  );
  assert.throws(
    () => compile(service({ entities: { Note } as any })),
    /^Error: entities of defineService is a list, and got something else\. Write entities: \[Note\]\.$/,
  );
  assert.throws(
    () => compile(service({ entities: undefined as any })),
    /defineService has no entities/,
  );
  assert.throws(() => compile(service({ views: {} as any })), /views of defineService is a list/);
  const bad = command("note.drop", {
    access: allow.public(),
    input: { note_id: f.ref(Note) },
    target: { by: "note_id" } as any,
    writes: write.delete(Note) as any,
    reads: Note as any,
  });
  assert.throws(
    () => compile(service({ commands: [bad] })),
    (err: Error) => {
      assert.deepEqual(err.message.split("\n"), [
        'note.drop.target has no entity. Write target: { entity: <the entity>, by: "<the input that finds the row>" }.',
        "note.drop.reads is a list, and got something else. Write reads: [...].",
        "note.drop.writes is a list, and got something else. Write writes: [write.update(...)].",
      ]);
      return true;
    },
  );
});

test("an unknown key that holds a rule or a definition is named, not its inside", () => {
  const withAccess = view("note.list", {
    from: Note,
    fields: ["text"],
    access: allow.role("member"),
  } as any);
  assert.throws(
    () => compile(service({ views: [withAccess] })),
    /^Error: note\.list has the unknown key "access"\. A view has no access rule: who may read is said in the visibility of the entity\.$/,
  );
  assert.throws(
    () => compile(service({ wiews: [view("note.all", { from: Note, fields: ["text"] })] } as any)),
    /^Error: defineService has the unknown key "wiews"\. Did you mean "views"\?$/,
  );
  const acces = command("note.add", { acces: allow.public(), access: allow.public() } as any);
  assert.throws(
    () => compile(service({ commands: [acces] })),
    /note\.add has the unknown key "acces"\. Did you mean "access"\?/,
  );
  const odd = entity("Note", { ...Note.def, zzzzzz: allow.public() } as any);
  assert.throws(
    () => compile(service({ entities: [odd] })),
    /Note has the unknown key "zzzzzz"\. The keys are: description, track_creator, fields,/,
  );
  // Somewhere the language does not know the keys, the value is said in words.
  assert.throws(
    () => compile(service({ extensions: { x: { rule: allow.public(), of: Note } } })),
    /\/extensions\/x\/rule has a value that cannot be written as JSON: an allow\.\* or forbid\.\* rule\. Only texts/,
  );
  assert.throws(
    () => compile(service({ extensions: { of: Note } })),
    /cannot be written as JSON: the entity "Note"/,
  );
});

test("a client whose kind is missing or does not exist is never exposed by default", () => {
  const web = { label: "Web", auth: "session", default_exposed: true };
  assert.throws(
    () => compile(service({ clients: { web: { ...web, actor_kind: "human" } } as any })),
    /^Error: Client "web" cannot have default_exposed: its actor_kind is "human", and only "user" can have it\. The kinds are: user, service, agent, anonymous\.$/,
  );
  assert.throws(
    () => compile(service({ clients: { web } as any })),
    /^Error: Client "web" cannot have default_exposed: its actor_kind is missing, and only "user"/,
  );
  for (const actor_kind of ["service", "agent", "anonymous"]) {
    assert.throws(
      () => compile(service({ clients: { web: { ...web, actor_kind } } as any })),
      /^Error: Client "web" is not used by people and cannot have default_exposed\. List it on each view and command it may use\.$/,
    );
  }
  // Without default_exposed, the validator names the kinds.
  const clients = { web: { label: "Web", auth: "session", actor_kind: "human" } } as any;
  const { errors } = validate(compile(service({ clients })));
  assert.deepEqual(
    errors.map((x) => `${x.code} ${x.path}`),
    ["SCHEMA /clients/web/actor_kind"],
  );
  assert.match(errors[0]!.message, /user, service, agent, anonymous/);
});

test("a tool may keep an object with __kind and def of its own under extensions", () => {
  const extensions = {
    my_tool: { __kind: "widget", def: { a: 1 }, list: [{ __kind: "x", def: {} }] },
  };
  const doc = compile(service({ extensions }));
  assert.deepEqual(doc.extensions, extensions);
  assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] });
});

test("today, with days, in a condition and as a default", () => {
  assert.deepEqual(e.lte("row.due_on", "request.today"), e.lte("row.due_on", e.today()));
  assert.deepEqual(e.today(0), { var: "request.today" });
  assert.deepEqual(e.lte("row.due_on", e.today(14)), {
    op: "lte",
    left: { var: "row.due_on" },
    right: { var: "request.today", days: 14 },
  });
  const Loan = (fields: any) =>
    entity("Loan", { fields, visibility: { row: allow.authenticated() } });
  const loans = (fields: any, time_zone?: string) =>
    service({
      service: { id: "loans", name: "Loans", version: "1.0.0", ...(time_zone && { time_zone }) },
      entities: [Loan(fields)],
      views: [],
    });
  const fields = {
    lent_on: f.date().default("request.today"),
    due_on: f.date().default(e.today(30)),
    made_at: f.timestamp().default("request.now"),
    // On another type the text is a value, as before. e.lit is the value itself too.
    note: f.string().default("request.today"),
    other: f.string().default(e.lit("request.now")),
  };
  const doc = compile(loans(fields, "Europe/Oslo"));
  assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] });
  assert.equal(doc.service.time_zone, "Europe/Oslo");
  assert.deepEqual(
    Object.values<any>(doc.entities.Loan.fields).map((field) => field.default),
    [
      { var: "request.today" },
      { var: "request.today", days: 30 },
      { var: "request.now" },
      "request.today",
      "request.now",
    ],
  );
  const codes = (fields: any, zone?: string) =>
    validate(compile(loans(fields, zone))).errors.map(
      (x) => `${x.code} ${x.path.split("/").at(-1)}`,
    );
  assert.deepEqual(codes({ on: f.date().default("request.today") }), ["UNKNOWN_VARIABLE var"]);
  // The wrong one of the two is told which to use, and not that it is no date.
  const [wrong] = validate(compile(loans({ on: f.date().default("request.now") }, "UTC"))).errors;
  assert.equal(wrong!.code, "INVALID_DEFAULT");
  assert.match(wrong!.message, /Use "request\.today"/);
  assert.deepEqual(codes({ on: f.string().default(e.today(1)) }, "UTC"), [
    "INVALID_DEFAULT default",
  ]);
  assert.deepEqual(codes({ on: f.date().default(e.today(1.5)) }, "UTC"), ["SCHEMA days"]);
  assert.throws(
    () => compile(loans({ on: f.date().default(e.today(Number.NaN)) }, "UTC")),
    /cannot be written as JSON: NaN/,
  );
});

test("a stored list", () => {
  const Company = (tags: any) =>
    entity("Company", {
      fields: { name: f.string(), tags },
      visibility: { row: allow.authenticated(), open: ["name", "tags"] },
    });
  const tags = f.string().length(1, 40).array();
  const companies = service({
    entities: [Company(tags)],
    views: [
      view("company.list", {
        from: "Company",
        params: { tag: f.string().optional() },
        where: e.given("param.tag", e.in("param.tag", "row.tags")),
        fields: ["id", "name", "tags"],
      }),
    ],
  });
  const doc = compile(companies);
  assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] });
  assert.equal(doc.entities.Company.fields.tags.array, true);
  const category = choiceSet("category", { managed_by_roles: ["member"] });
  for (const [field, why] of [
    [tags.nullable(), /cannot be \.nullable\(\)\./],
    [f.int().default(1).array(), /cannot be given a \.default\(\)\./],
    [f.ref("User").array(), /cannot be a list of f\.ref\(\)\./],
    [f.choice(category).array(), /cannot be a list of f\.choice\(\)\./],
  ] as const) {
    const input = service({ entities: [Company(field)], views: [], choice_sets: [category] });
    assert.throws(() => compile(input), why);
    assert.throws(
      () => compile(input),
      /^Error: Company\.tags is a stored list.*an entity of its own/,
    );
  }
});

test("a value says which entity its id belongs to", () => {
  const Depot = entity("Depot", { fields: {}, visibility: { row: allow.authenticated() } });
  const Shipment = entity("Shipment", {
    fields: { depot_id: f.ref(Depot).unique().onDelete("cascade") },
    visibility: { row: allow.authenticated() },
  });
  const drop = (input: any) =>
    service({
      entities: [Depot, Shipment],
      views: [
        view("shipment.list", { from: Shipment, params: { at: f.ref(Depot) }, fields: ["id"] }),
      ],
      commands: [
        command("shipment.drop", {
          access: allow.authenticated(),
          input,
          output: { depots: f.ref(Depot).array() },
          target: { entity: Shipment, by: "shipment_id" },
          writes: [write.delete(Shipment)],
        }),
      ],
      events: [event("Dropped", { payload: { depot_id: Shipment.fields.depot_id } })],
    });
  const doc = compile(drop({ shipment_id: f.ref(Shipment) }));
  const uuid = { type: "uuid" };
  assert.deepEqual(doc.views["shipment.list"].params.at, { ...uuid, references: "Depot" });
  const { input, output } = doc.commands["shipment.drop"];
  assert.deepEqual(input.shipment_id, { ...uuid, references: "Shipment" });
  assert.deepEqual(output.depots, { ...uuid, array: true, references: "Depot" });
  // What only matters for storage still does not follow along.
  assert.deepEqual(doc.events.Dropped.payload.depot_id, { ...uuid, references: "Depot" });
  assert.deepEqual(validate(doc).errors, []);

  const { errors } = validate(compile(drop({ shipment_id: f.ref(Depot) })));
  assert.deepEqual(
    errors.map((x) => `${x.code} ${x.path}`),
    ["INVALID_TARGET /commands/shipment.drop/target/by"],
  );
});

test("totals, the condition of an error and the options of a set go into the document", () => {
  const Deal = entity("Deal", {
    fields: { stage: f.string(), amount: f.decimal(2) },
    visibility: { row: allow.authenticated(), open: ["stage", "amount"] },
  });
  const deals = (totals: any) =>
    service({
      entities: [Deal],
      views: [view("deal.pipeline", { from: Deal, fields: ["stage"], totals })],
    });
  const totals = { deals: { op: "count" }, value: { op: "sum", field: "amount" } };
  const doc = compile(deals(totals));
  assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] });
  assert.deepEqual(doc.views["deal.pipeline"].totals, totals);
  assert.deepEqual(errorsOf(deals({ value: { op: "sum", field: "stage" } })), ["INVALID_TOTAL"]);

  const close = (when: any) =>
    service({
      commands: [
        command("note.close", {
          access: allow.authenticated(),
          input: { note_id: f.ref(Note) },
          target: { entity: Note, by: "note_id" },
          errors: { Empty: { status: 409, when }, Other: 422 },
        }),
      ],
    });
  const closed = compile(close(e.eq("target.text", "")));
  assert.deepEqual(closed.commands["note.close"].errors, {
    Empty: {
      status: 409,
      when: { op: "eq", left: { var: "target.text" }, right: { lit: "" } },
    },
    Other: 422,
  });
  assert.deepEqual(validate(closed).errors, []);
  // A rule is not a condition, and is never dropped without a word.
  assert.throws(
    () => compile(close(allow.owner())),
    /errors\/Empty\/when .*an allow\.\* or forbid/,
  );

  const options = [{ key: "road", label: "Road", color: "#0a66c2" }];
  const set = choiceSet("category", { managed_by_roles: ["member"], options });
  assert.deepEqual(compile(service({ choice_sets: [set] })).choice_sets.category.options, options);
});

test("the types catch wrong field names", () => {
  const totals = { notes: { op: "count" } } as const;
  view("x", { from: Note, fields: ["text"], totals, sort_by: ["notes", "text"] });
  // @ts-expect-error there is no such field or total
  view("x", { from: Note, fields: ["text"], totals, sort_by: ["note"] });
  // @ts-expect-error there is no such field to sum
  view("x", { from: Note, fields: [], totals: { sum: { op: "sum", field: "txt" } } });
  view("x", { from: "Note", fields: [], totals: { sum: { op: "sum", field: "any_name" } } });

  const Deal = entity("Deal", {
    fields: {
      stage: f.string().nullable(),
      closed: f.bool(),
      note_id: f.ref(Note),
      amount: f.decimal(2).min("0.00").nullable(),
      units: f.int().default(1),
    },
    visibility: { row: allow.owner() },
  });
  const sum = (field: "amount" | "units" | "version") =>
    view("x", { from: Deal, fields: [], totals: { sum: { op: "sum", field } } });
  sum("amount");
  // A field whose kind the types do not know is left to vard build.
  const loose: Field = f.int();
  const Loose = entity("Loose", { fields: { loose }, visibility: { row: allow.owner() } });
  view("x", { from: Loose, fields: [], totals: { sum: { op: "sum", field: "loose" } } });
  // @ts-expect-error a text cannot be summed
  view("x", { from: Deal, fields: [], totals: { sum: { op: "sum", field: "stage" } } });
  // @ts-expect-error a bool cannot be summed
  view("x", { from: Deal, fields: [], totals: { sum: { op: "sum", field: "closed" } } });
  // @ts-expect-error an id cannot be summed
  view("x", { from: Deal, fields: [], totals: { sum: { op: "sum", field: "note_id" } } });
  // @ts-expect-error a system field other than version cannot be summed
  view("x", { from: Deal, fields: [], totals: { sum: { op: "sum", field: "created_at" } } });

  // @ts-expect-error there is no such field
  view("x", { from: Note, fields: ["txt"] });
  // @ts-expect-error a system field cannot be written
  write.update(Note, "version");
  // @ts-expect-error a decimal has limits as text
  f.decimal(2).min(0);
  // @ts-expect-error only text has a pattern
  f.int().pattern("x");
});

test("lists written as const are taken wherever a list is read", () => {
  const people = { fields: ["name"], sort_by: [{ field: "name", dir: "asc" }] } as const;
  const own = { fields: ["text"], where: [e.notNull("row.text")] } as const;
  const fields = ["id", "text"] as const;
  const clients = ["web", "bot"] as const;
  const roles = ["member", "admin"] as const;
  const texts = ["a", "b"] as const;

  const Kind = enumType("Kind", texts);
  const set = choiceSet("topic", {
    clients,
    managed_by_roles: roles,
    options: [{ key: "road", label: "Road" }] as const,
  });
  const Done = event("Done", { payload: {} });
  const Mail = port("Mail", { methods: {} });
  const indexes = [{ fields: ["text"], unique: true }] as const;
  const Page = entity("Page", {
    fields: {
      text: f.string(),
      kind: f.enum(Kind),
      topic_id: f.choice(set),
      page_id: f.ref("Page").nullable(),
      scan: f.file({ accept: ["image/png"] as const, max_bytes: 10 }),
    },
    relations: { pages: hasMany("Page", "page_id") },
    indexes,
    visibility: {
      row: { permit: [allow.role(...roles)] as const, forbid: [forbid.role("guest")] as const },
      open: ["text", "page_id"] as const,
    },
  });
  const input = {
    roles: ["member", "admin", "guest"] as const,
    types: [Kind] as const,
    choice_sets: [set] as const,
    entities: [Page] as const,
    views: [
      view("page.list", {
        from: Page,
        clients,
        where: [e.in("row.text", texts), e.in("row.text", e.lit(texts))] as const,
        fields,
        sort_by: fields,
        include: { pages: own, created_by: { fields: people.fields } },
      }),
      view("page.tree", { from: "Page", fields, include: { pages: { ...own, include: {} } } }),
    ] as const,
    commands: [
      command("page.edit", {
        access: allow.authenticated(),
        clients,
        reads: [Page] as const,
        writes: [write.create(Page, ...(["text"] as const)), write.delete(Page)] as const,
        emits: [Done] as const,
        uses_ports: [Mail] as const,
      }),
    ] as const,
    events: [Done] as const,
    ports: [Mail] as const,
  };
  const doc = compile(service(input));
  assert.deepEqual(doc.views["page.list"].fields, ["id", "text"]);
  assert.deepEqual(doc.views["page.list"].include.pages.fields, ["text"]);
  assert.deepEqual(doc.views["page.list"].where.args[0].right, { lit: ["a", "b"] });
  assert.deepEqual(doc.commands["page.edit"].clients, ["web", "bot"]);

  // An include can be shared as a whole, and the names in a shared list are still checked.
  const include: Record<string, IncludeInput> = { created_by: people };
  view("page.more", { from: Page, fields, include });
  // @ts-expect-error there is no such field
  view("page.wrong", { from: Page, fields: ["id", "txt"] as const });
});

test("an error can have the status of an outside service that fails, and then no when", () => {
  const send = (errors: CommandInput["errors"]) =>
    service({ commands: [command("note.send", { access: allow.authenticated(), errors })] });
  const errors = { BadAnswer: 502, Down: 503, Slow: 504 };
  assert.deepEqual(validate(compile(send(errors))).errors, []);
  assert.deepEqual(compile(send(errors)).commands["note.send"].errors, errors);
  for (const status of [500, 501, 505])
    assert.deepEqual(errorsOf(send({ Down: status })), ["SCHEMA"]);
  const when = e.eq("actor.role", "member");
  assert.deepEqual(errorsOf(send({ Down: { status: 503, when } })), ["SCHEMA"]);
});
