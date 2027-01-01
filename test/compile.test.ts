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
