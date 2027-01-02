import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "vard-format";
import caseworkApp from "vard-format/conformance/apps/casework/app.json" with { type: "json" };
import staffApp from "vard-format/conformance/apps/staff/app.json" with { type: "json" };
import {
  allow,
  command,
  compile,
  defineService,
  e,
  entity,
  enumType,
  event,
  f,
  forbid,
  hasMany,
  type ServiceInput,
  view,
  write,
} from "../src/index.ts";
import casework from "./apps/casework.ts";
import staff from "./apps/staff.ts";

test("the apps of the standard come out exactly as they are written there", () => {
  assert.deepEqual(compile(staff), staffApp);
  assert.deepEqual(compile(casework), caseworkApp);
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

test("a text in a list, and the root in any case, follow the same rule", () => {
  // A list is values: what is a variable alone is a value here, as before.
  assert.deepEqual(e.in("row.text", ["row.status", "a.b", 1]), {
    op: "in",
    left: { var: "row.text" },
    right: { lit: ["row.status", "a.b", 1] },
  });
  assert.throws(
    () => e.in("row.kind", ["open", "user.created"]),
    /^Error: "user\.created" is not a variable.*The caller is "actor".*write e\.lit\("user\.created"\)\. In a list, wrap the whole list: e\.lit\(\[\.\.\.\]\)\.$/,
  );
  assert.throws(() => e.in("row.kind", ["row.a.b"]), /"row\.a\.b" is not a variable/);
  assert.throws(() => e.in("row.kind", ["params.q"]), /Did you mean "param\.q"\?/);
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

test("the types catch wrong field names", () => {
  // @ts-expect-error there is no such field
  view("x", { from: Note, fields: ["txt"] });
  // @ts-expect-error a system field cannot be written
  write.update(Note, "version");
  // @ts-expect-error a decimal has limits as text
  f.decimal(2).min(0);
  // @ts-expect-error only text has a pattern
  f.int().pattern("x");
});
