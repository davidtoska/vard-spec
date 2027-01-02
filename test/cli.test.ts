import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "vard-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const vard = (...args: string[]) => pipe("", ...args);
const pipe = (input: string, ...args: string[]) => {
  const run = spawnSync(process.execPath, [join(root, "src/cli.ts"), ...args], {
    cwd: dir,
    encoding: "utf8",
    input,
  });
  return { code: run.status, out: run.stdout, err: run.stderr };
};
const staff = join(root, "test/apps/staff.ts");

test("build, check and diff work together", () => {
  assert.equal(vard("build", staff, "--check").code, 2, "there is no file yet");
  assert.equal(vard("build", staff).code, 0);
  assert.equal(vard("build", staff, "--check").code, 0);
  assert.match(vard("check").out, /vard\.json is valid/);

  const file = join(dir, "vard.json");
  const old = readFileSync(file, "utf8");
  writeFileSync(join(dir, "old.json"), old);
  assert.match(vard("diff", "old.json", "vard.json").out, /No changes/);

  const doc = JSON.parse(old);
  doc.commands["employee.updateProfile"].writes.Employee.update.push("salary");
  writeFileSync(file, JSON.stringify(doc));
  const found = vard("diff", "old.json", "vard.json");
  assert.equal(found.code, 0);
  assert.match(found.out, /A person should approve this \(1\)[\s\S]*Can now change "salary"/);
  assert.equal(vard("diff", "old.json", "vard.json", "--fail-on", "breaking").code, 0);
  assert.equal(vard("diff", "old.json", "vard.json", "--fail-on", "review,breaking").code, 1);
  assert.equal(
    JSON.parse(vard("diff", "old.json", "vard.json", "--json").out).changes[0].code,
    "WRITE_ADDED",
  );
  assert.equal(vard("build", staff, "--check").code, 1, "the file was changed by hand");

  // One of the documents can be piped in, also with a byte order mark.
  assert.match(pipe(`\uFEFF${old}`, "diff", "-", "vard.json").out, /Can now change "salary"/);
  assert.match(pipe(old, "diff", "vard.json", "-").out, /Can no longer change "salary"/);
  assert.equal(pipe(old, "check", "-").code, 0);
  assert.equal(pipe("", "check", "-").code, 2);
});

test("an invalid document gives 1, and wrong use gives 2", () => {
  const bad = join(dir, "bad.json");
  writeFileSync(bad, '{"format":"vard/1"}');
  assert.equal(vard("check", bad).code, 1);
  assert.equal(JSON.parse(vard("check", bad, "--json").out).valid, false);
  for (const args of [
    ["nothing"],
    ["check", "missing.json"],
    ["check", "a", "b"],
    ["check", "--jsn"],
    ["build", "missing.ts"],
    ["diff", "one.json"],
    ["diff", bad, bad],
    ["diff", "-", "-"],
    ["diff", "--base", "main", "vard.json"],
    ["diff", "a", "b", "--fail-on", "reviews"],
  ]) {
    const result = vard(...args);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.err, /^vard: /);
  }
  assert.match(vard("--help").out, /vard build/);
  assert.match(vard("--version").out, /^\d+\.\d+\.\d+/);
});

/** A spec file outside the package, that imports the language from here. */
const spec = (name: string, code: string) => {
  const file = join(dir, name);
  const from = pathToFileURL(join(root, "src/index.ts")).href;
  const head = `import { allow, choiceSet, command, defineService, e, entity, enumType, event, f, forbid, port, view, write } from "${from}";\n`;
  const service = (body: string) => `export default defineService({
  service: { id: "clinic", name: "Clinic", version: "1.0.0" },
  clients: { web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true } },
  roles: ["member"],
  ${body}
});\n`;
  writeFileSync(file, head + code.replace(/SERVICE\(([\s\S]*)\)$/, (_, body) => service(body)));
  return file;
};
const PATIENT = `const Patient = entity("Patient", {
  fields: { name: f.string(), owner_id: f.ref("User").nullable() },
  visibility: { row: allow.authenticated(), open: ["name", "owner_id"] },
});
`;

test("an object that is used but not listed is named, all of them at once", () => {
  const file = spec(
    "unlisted.ts",
    `${PATIENT}const Kind = enumType("Kind", ["card"]);
const reason = choiceSet("reason", { managed_by_roles: ["member"] });
const Payment = entity("Payment", {
  fields: { patient_id: f.ref(Patient), kind: f.enum(Kind) },
  visibility: { row: allow.authenticated() },
});
const Paid = event("Paid", { payload: { payment_id: f.ref(Payment) } });
const Bank = port("Bank", { methods: {} });
SERVICE(
  entities: [Patient],
  views: [view("payment.list", { from: Payment, fields: ["id"] })],
  commands: [
    command("pay.make", {
      access: allow.authenticated(),
      input: { patient_id: f.ref(Patient), kind: f.enum(Kind).optional(), reason_id: f.choice(reason) },
      writes: [write.create(Payment, "patient_id")],
      emits: [Paid],
      uses_ports: [Bank],
    }),
    command("pay.undo", {
      access: allow.authenticated(),
      input: { payment_id: f.ref(Payment) },
      target: { entity: Payment, by: "payment_id" },
      writes: [write.delete(Payment)],
    }),
  ],
)`,
  );
  const result = vard("build", file);
  assert.equal(result.code, 2);
  assert.equal(
    result.err.replaceAll("\r\n", "\n"),
    `vard: "Payment" is used by payment.list, pay.make, pay.undo, and is not in entities of defineService.
      "Kind" is used by pay.make, and is not in types of defineService.
      "reason" is used by pay.make, and is not in choice_sets of defineService.
      "Paid" is used by pay.make, and is not in events of defineService.
      "Bank" is used by pay.make, and is not in ports of defineService.
`,
  );
});

test("fields that are undefined are all named, and said to be undefined", () => {
  const file = spec(
    "renamed.ts",
    `${PATIENT}const old = Patient.fields as any;
SERVICE(
  entities: [Patient],
  views: [view("patient.list", { from: Patient, params: { reason: old.reason }, fields: ["name"] })],
  commands: [
    command("patient.add", { access: allow.authenticated(), input: { reason: old.reason } }),
    command("patient.edit", { access: allow.authenticated(), output: { reason: old.reason } }),
  ],
)`,
  );
  const result = vard("build", file);
  assert.equal(result.code, 2);
  const lines = result.err.trim().split(/\r?\n/);
  assert.equal(lines.length, 3);
  assert.match(
    lines[0]!,
    /^vard: patient\.list\.params\.reason is undefined\. .*renamed or removed/,
  );
  assert.match(lines[1]!, /^ {6}patient\.add\.input\.reason is undefined\./);
  assert.match(lines[2]!, /^ {6}patient\.edit\.output\.reason is undefined\./);
});

test("an exception in the spec file has a place", () => {
  const file = spec("throws.ts", `const nothing: any = undefined;\n\nexport default nothing.y;\n`);
  const result = vard("build", file);
  assert.equal(result.code, 2);
  assert.match(result.err, /^vard: Cannot read properties of undefined/);
  // The import is line 1, so the mistake is on line 4.
  assert.ok(result.err.includes(`at ${file}:4:`), result.err);

  // Also when the language itself throws, the place is the line of the user.
  const inside = spec(
    "inside.ts",
    `\nconst Task = entity("Task", {\n  fields: { owner_id: f.ref(undefined as any) },\n  visibility: { row: allow.public() },\n});\n`,
  );
  const thrown = vard("build", inside);
  assert.equal(thrown.code, 2);
  assert.ok(thrown.err.includes(`at ${inside}:4:`), thrown.err);
});

test("a message names what to write in the language", () => {
  const file = spec(
    "hints.ts",
    `const Clinic = entity("Clinic", {
  fields: { name: f.string() },
  visibility: { row: allow.authenticated(), open: ["name"] },
});
const Patient = entity("Patient", {
  fields: { name: f.string(), owner_id: f.ref("User").nullable(), clinic_id: f.ref(Clinic) },
  visibility: {
    row: allow.where(e.exists("row.clinic", "c", () => e.always())),
    open: ["name", "owner_id"],
  },
});
const mine = allow.where(e.eq("row.owner_id", "actor.id"));
SERVICE(
  entities: [Clinic, Patient],
  views: [
    view("patient.list", {
      from: Patient,
      params: { owner_id: f.uuid().optional() },
      where: e.eq("row.owner_id", "param.owner_id"),
      fields: ["name", "version"],
    }),
  ],
  commands: [
    command("patient.rename", {
      access: mine,
      input: { patient_id: f.ref(Patient) },
      target: { entity: Patient, by: "patient_id" },
    }),
    command("patient.hide", {
      access: { permit: allow.authenticated(), forbid: forbid.owner("owner_id") },
      input: { patient_id: f.ref(Patient) },
      target: { entity: Patient, by: "patient_id" },
    }),
  ],
)`,
  );
  const result = vard("build", file, "--out", "hints.json");
  assert.equal(result.code, 1);
  const hint = (code: string) =>
    new RegExp(`^(error|warning) ${code} (/.*)\\r?\\n  .*\\r?\\n  In the spec: (.*)$`, "m").exec(
      result.err,
    );
  assert.match(hint("UNKNOWN_VARIABLE")![3]!, /the row is the target: write "target\.owner_id"/);
  assert.match(hint("OPTIONAL_PARAM_IN_FILTER")![3]!, /e\.given\("param\.owner_id", /);
  assert.match(hint("NULLABLE_IN_FORBID")![3]!, /e\.notNull\("target\.owner_id"\)/);
  assert.match(hint("HIDDEN_FIELD")![3]!, /open: \[/);
  assert.match(hint("EXISTS_ALWAYS_TRUE")![3]!, /rule of the parent again/);
  assert.equal(result.err.match(/In the spec: /g)!.length, 5);
});

test("the condition of an error has a hint of its own", () => {
  const file = spec(
    "when.ts",
    `${PATIENT}SERVICE(
  entities: [Patient],
  views: [],
  commands: [
    command("patient.rename", {
      access: allow.authenticated(),
      input: { patient_id: f.ref(Patient), ends_on: f.date().optional(), starts_on: f.date() },
      target: { entity: Patient, by: "patient_id" },
      errors: { Backwards: { status: 422, when: e.lt("input.ends_on", "input.starts_on") } },
    }),
  ],
)`,
  );
  const result = vard("build", file, "--out", "when.json");
  assert.equal(result.code, 0, result.err);
  assert.match(
    result.err,
    /^warning NULLABLE_IN_FORBID \/commands\/patient\.rename\/errors\/Backwards\/when\/left\r?\n {2}.*\r?\n {2}In the spec: Write when: e\.and\(e\.notNull\("input\.ends_on"\), .*e\.or\(e\.isNull\("input\.ends_on"\)/,
  );
});

test("build warns about what is valid and hardly meant", () => {
  const code = (
    zone: string,
  ) => `import { allow, command, defineService, e, entity, f, forbid, write } from "${pathToFileURL(join(root, "src/index.ts")).href}";
const Depot = entity("Depot", {
  fields: { name: f.string(), active: f.bool().default(true), closed_on: f.date().nullable(), closed_at: f.timestamp().nullable(), opened_on: f.date().default("request.today") },
  visibility: {
    row: allow.any(allow.self(), allow.authenticated()),
    open: ["name"],
    fields: { active: allow.owner() },
  },
});
const Scan = entity("Scan", {
  fields: { depot_id: f.ref(Depot), worker_id: f.ref("User"), code: f.uuid() },
  visibility: {
    row: { permit: allow.any(allow.owner("depot_id"), allow.owner("worker_id")), forbid: forbid.owner("code") },
  },
});
const User = entity("User", { track_creator: false, fields: {}, visibility: { row: allow.self() } });
export default defineService({
  service: { id: "depots", name: "Depots", version: "1.0.0", time_zone: "${zone}" },
  clients: { web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true } },
  roles: ["member"],
  entities: [User, Depot, Scan],
  views: [],
  commands: [
    command("depot.edit", {
      access: allow.authenticated(),
      input: { depot_id: f.ref(Depot), name: f.string(), active: Depot.fields.active },
      target: { entity: Depot, by: "depot_id" },
      writes: [write.update(Depot, "name", "active")],
    }),
    // The default is what is wanted for a new row, and for another entity than the target.
    command("depot.add", {
      access: allow.authenticated(),
      input: { name: f.string(), active: Depot.fields.active },
      writes: [write.create(Depot, "name", "active"), write.update(Depot, "active")],
    }),
    // The day and the time it is done are right to store. A default that the field has is not sure.
    command("depot.close", {
      access: allow.authenticated(),
      input: { depot_id: f.ref(Depot), closed_on: f.date().default(e.today(1)), closed_at: f.timestamp().default("request.now") },
      target: { entity: Depot, by: "depot_id" },
      writes: [write.update(Depot, "closed_on", "closed_at")],
    }),
    command("depot.move", {
      access: allow.authenticated(),
      input: { depot_id: f.ref(Depot), opened_on: Depot.fields.opened_on },
      target: { entity: Depot, by: "depot_id" },
      writes: [write.update(Depot, "opened_on")],
    }),
    command("scan.drop", {
      access: allow.any(allow.owner("depot_id"), allow.self()),
      input: { scan_id: f.ref(Scan) },
      target: { entity: Scan, by: "scan_id" },
      writes: [write.delete(Scan)],
    }),
  ],
});
`;
  const file = join(dir, "advice.ts");
  writeFileSync(file, code("Europe/Olso"));
  const result = vard("build", file, "--out", "advice.json");
  assert.equal(result.code, 0, result.err);
  const lines = result.err.trim().split(/\r?\n/);
  assert.deepEqual(
    lines.map((line) => line.replace(/^warning: /, "").split(/, and |\. /)[0]),
    [
      'Node.js does not know the time zone "Europe/Olso" in service',
      "Depot.visibility.row compares the id of a Depot with the caller's id",
      'Scan.visibility.row compares "depot_id" with the caller\'s id',
      'Scan.visibility.row compares "code" with the caller\'s id',
      'depot.edit updates "active"',
      'depot.move updates "opened_on"',
      'scan.drop.access compares "depot_id" with the caller\'s id',
      "scan.drop.access compares the id of a Scan with the caller's id",
    ],
  );
  assert.match(lines[2]!, /"depot_id" refers to Depot\..*f\.ref\(User\)/);
  assert.match(lines[3]!, /"code" does not refer to User\./);
  assert.match(lines[4]!, /sets the stored value back to the default\./);
  assert.match(lines[5]!, /sets the stored value to request\.today, .*f\.date\(\)\.optional\(\)/);
  assert.ok(lines.every((line) => line.startsWith("warning: ")));
  // --check says the same, and a zone that is known is not mentioned.
  assert.equal(vard("build", file, "--out", "advice.json", "--check").err, result.err);
  writeFileSync(file, code("Europe/Oslo"));
  assert.doesNotMatch(vard("build", file, "--out", "advice.json").err, /time zone/);
  // The apps and the example have nothing of the kind. Planner has the three it has on purpose.
  const planner = vard("build", join(root, "test/apps/planner.ts"), "--out", "out/planner.json");
  assert.doesNotMatch(planner.err, /^warning: /m);
  assert.equal(planner.err.match(/^warning NULLABLE_IN_FORBID /gm)!.length, 3, planner.err);
});

test("a path through a relation stops the build, with the line it is on", () => {
  const file = spec(
    "path.ts",
    `${PATIENT}const Visit = entity("Visit", {
  fields: { patient_id: f.ref(Patient), note: f.string() },
  visibility: {
    row: allow.where(e.neq("row.patient.name", "row.note")),
    open: ["note"],
  },
});
SERVICE(entities: [Patient, Visit], views: [], commands: [])`,
  );
  const result = vard("build", file, "--out", "path.json");
  assert.equal(result.code, 2);
  assert.equal(
    result.err.replaceAll("\r\n", "\n"),
    `vard: "row.patient.name" is not a variable: a variable has one dot, as in "row.status". It would be taken as a fixed text, and compared as these words. To read a field of a related row, write e.exists("row.patient", "patient", (patient) => e.eq(patient.name, ...)). If you mean the text itself, write e.lit("row.patient.name").
      at ${file}:9:24
`,
  );
  assert.equal(vard("check", "path.json").code, 2, "nothing was written");
});

test("what is defined and not listed is named in a warning", () => {
  const file = spec(
    "lost.ts",
    `${PATIENT}const Kind = enumType("Kind", ["card"]);
const Spare = entity("Spare", { fields: {}, visibility: { row: allow.public() } });
const commands = [
  command("patient.add", { access: allow.authenticated() }),
  command("patient.drop", { access: allow.authenticated() }),
];
const views = [view("patient.list", { from: Patient, fields: ["name"] })];
const kept = command("patient.keep", { access: allow.authenticated() });
SERVICE(entities: [Patient], views: [], commands: [kept])`,
  );
  const result = vard("build", file, "--out", "lost.json");
  assert.equal(result.code, 0, "they are warnings");
  assert.equal(
    result.err.replaceAll("\r\n", "\n"),
    `warning: "Spare" is made with entity(...), and is not in entities of defineService. It is not in the document.
warning: "Kind" is made with enumType(...), and is not in types of defineService. It is not in the document.
warning: "patient.list" is made with view(...), and is not in views of defineService. It is not in the document.
warning: "patient.add", "patient.drop" are made with command(...), and are not in commands of defineService. They are not in the document.
`,
  );
  const doc = JSON.parse(readFileSync(join(dir, "lost.json"), "utf8"));
  assert.deepEqual(Object.keys(doc.commands), ["patient.keep"]);
  // A spec that lists everything has no such line, also when it has no User of its own.
  assert.equal(vard("build", staff, "--out", "out/quiet.json").err, "");
});

test("a service without the service key is told so", () => {
  const file = spec(
    "nokey.ts",
    `export default defineService({ name: "x", clients: {}, roles: [], entities: [], views: [], commands: [] } as any);\n`,
  );
  const result = vard("build", file);
  assert.equal(result.code, 2);
  assert.match(
    result.err,
    /the service has no "service" key\. Write defineService\(\{ service: \{ id: /,
  );
  const none = spec("noexport.ts", "export const x = 1;\n");
  assert.match(vard("build", none).err, /must have "export default defineService/);
});

test("the same message at several places is printed once", () => {
  const file = spec(
    "shared.ts",
    `${PATIENT}const staff = allow.role("dispacher");
const one = (name: string) =>
  command(name, { access: { permit: staff, forbid: forbid.role("member") }, clients: ["web", "kiosk"] });
export default defineService({
  service: { id: "clinic", name: "Clinic", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    kiosk: { label: "Kiosk", auth: "none", actor_kind: "anonymous" },
  },
  roles: ["member"],
  entities: [Patient],
  views: [],
  commands: [one("a.one"), one("a.two"), one("a.three")],
});
`,
  );
  const result = vard("build", file, "--out", "shared.json");
  assert.equal(result.code, 1);
  const err = result.err.replaceAll("\r\n", "\n");
  assert.ok(
    err.startsWith(`error UNKNOWN_ROLE /commands/a.one/access/permit/0/right/lit
  There is no role named "dispacher". The roles are: member.
  The same message for 2 more places:
    /commands/a.two/access/permit/0/right/lit
    /commands/a.three/access/permit/0/right/lit
`),
    err,
  );
  assert.equal(err.match(/error UNKNOWN_ROLE/g)!.length, 1);
  // The way out that the guide gives for a forbid and a caller who is not signed in.
  assert.match(
    err,
    /warning CLIENT_ALWAYS_DENIED \/commands\/a\.one\/clients\/1\n {2}.*\n {2}In the spec: If a forbid rule is what stops them.*forbid\.where\(e\.and\(e\.notNull\("actor\.role"\)/,
  );
});

test("a place with another hint is not put under the same message", () => {
  const body = (
    commands: string,
  ) => `${PATIENT}const plain = command("a.one", { access: allow.authenticated(), clients: ["web", "kiosk"] });
const stopped = command("a.two", {
  access: { permit: allow.public(), forbid: forbid.role("member") },
  clients: ["web", "kiosk"],
});
export default defineService({
  service: { id: "clinic", name: "Clinic", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    kiosk: { label: "Kiosk", auth: "none", actor_kind: "anonymous" },
  },
  roles: ["member"],
  entities: [Patient],
  views: [],
  commands: [${commands}],
});
`;
  const denied =
    /^warning CLIENT_ALWAYS_DENIED (\S+)\n {2}.*(\n {2}In the spec: If a forbid rule is what stops them.*)?(\n {2}The same message for .*)?$/gm;
  for (const commands of ["plain, stopped", "stopped, plain"]) {
    const result = vard("build", spec("hinted.ts", body(commands)), "--out", "hinted.json");
    const found = [...result.err.replaceAll("\r\n", "\n").matchAll(denied)];
    assert.deepEqual(
      found.map((m) => [m[1], m[2] !== undefined, m[3] !== undefined]).sort(),
      [
        ["/commands/a.one/clients/1", false, false],
        ["/commands/a.two/clients/1", true, false],
      ],
      result.err,
    );
  }
});

test("what is defined and dropped is named, also when memory has been freed", () => {
  const file = spec(
    "dropped.ts",
    `${PATIENT}(() => {
  command("patient.lost", { access: allow.authenticated() });
})();
await new Promise((done) => setTimeout(done, 0));
(globalThis as any).gc();
await new Promise((done) => setTimeout(done, 0));
SERVICE(entities: [Patient], views: [], commands: [])`,
  );
  const run = spawnSync(
    process.execPath,
    ["--expose-gc", join(root, "src/cli.ts"), "build", file, "--out", "dropped.json"],
    { cwd: dir, encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /^warning: "patient\.lost" is made with command\(\.\.\.\)/);
});

test("target in visibility is told to be row", () => {
  const file = spec(
    "target.ts",
    `const Patient = entity("Patient", {
  fields: { name: f.string(), owner_id: f.ref("User").nullable() },
  visibility: { row: allow.where(e.eq("target.owner_id", "actor.id")), open: ["name"] },
});
SERVICE(entities: [Patient], views: [], commands: [])`,
  );
  const result = vard("build", file, "--out", "target.json");
  assert.equal(result.code, 1);
  assert.match(
    result.err,
    /error UNKNOWN_VARIABLE .*\r?\n {2}.*\r?\n {2}In the spec: .*write "row\.owner_id"/,
  );
});

test("check names it too, but --json is as the validator gave it", () => {
  const doc = JSON.parse(readFileSync(join(dir, "vard.json"), "utf8"));
  doc.entities.Employee.visibility.open = [];
  writeFileSync(join(dir, "hidden.json"), JSON.stringify(doc));
  const told = vard("check", "hidden.json");
  assert.equal(told.code, 1);
  assert.match(
    told.out,
    /error HIDDEN_FIELD .*\r?\n {2}.*\r?\n {2}In the spec: Add the field to open/,
  );
  const json = JSON.parse(vard("check", "hidden.json", "--json").out);
  assert.deepEqual(Object.keys(json), ["valid", "errors", "warnings"]);
  assert.deepEqual(Object.keys(json.errors[0]), ["severity", "code", "path", "message"]);
  assert.doesNotMatch(JSON.stringify(json), /In the spec/);
});

test("every option in --help is in the documentation, and works", () => {
  const help = vard("--help").out;
  const options = [...new Set(help.match(/--[a-z-]+/g))].sort();
  assert.deepEqual(options, ["--check", "--fail-on", "--help", "--json", "--out", "--version"]);
  const docs = ["README.md", "docs/getting-started.md"].map((file) =>
    readFileSync(join(root, file), "utf8"),
  );
  for (const option of options) {
    assert.ok(
      docs.some((text) => text.includes(option)),
      `${option} is not documented`,
    );
  }
  assert.equal(vard("build", staff, "--out", "out/staff.json").code, 0);
  assert.equal(vard("build", staff, "--out", "out/staff.json", "--check").code, 0);
  assert.equal(vard("check", "out/staff.json", "--json").code, 0);
  // Every level that --fail-on takes is in the help, and so is what the exit code is without it.
  assert.match(help, /--fail-on review,breaking,data,info\]/);
  assert.match(help, /The exit code is 0 whatever is found/);
  assert.equal(vard("diff", "out/staff.json", "out/staff.json", "--fail-on", "info").code, 0);
  assert.equal(vard("build", "--help").out, help);
  assert.equal(vard("-h").out, help);
});

/** The lines that only vard build gives, without the word in front. */
const advised = (err: string) =>
  err
    .split(/\r?\n/)
    .filter((line) => line.startsWith("warning: "))
    .map((line) => line.slice("warning: ".length));

test("a where on a field that a role may never read is warned about, and nothing else is", () => {
  const code = (
    userRule: string,
    views: string,
  ) => `import { allow, defineService, e, entity, f, forbid, hasMany, view } from "${pathToFileURL(join(root, "src/index.ts")).href}";
const User = entity("User", {
  track_creator: false,
  fields: { name: f.string() },
  relations: { applications: hasMany("Application", "user_id") },
  visibility: { row: allow.public(), open: ["name"] },
});
const Application = entity("Application", {
  fields: { user_id: f.ref(User), score: f.int(), note: f.string().nullable(), text: f.string() },
  visibility: {
    row: allow.any(allow.role("recruiter", "manager"), allow.owner("user_id")),
    open: ["text"],
    fields: {
      user_id: ${userRule},
      score: { permit: allow.authenticated(), forbid: forbid.role("candidate") },
      note: allow.role("recruiter"),
    },
  },
});
const view_ = (name, where, more = {}) => view(name, { from: Application, clients: ["web"], where, fields: ["id"], ...more });
export default defineService({
  service: { id: "jobs", name: "Jobs", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    open: { label: "Open", auth: "none", actor_kind: "anonymous" },
  },
  roles: ["recruiter", "manager", "candidate"],
  entities: [User, Application],
  views: [${views}],
  commands: [],
});
`;
  const build = (userRule: string, views: string) => {
    const file = join(dir, "filters.ts");
    writeFileSync(file, code(userRule, views));
    const result = vard("build", file, "--out", "filters.json");
    assert.equal(result.code, 0, result.err);
    return advised(result.err).map((line) => line.split(", which they")[0]);
  };
  const mine = `view_("application.mine", e.eq("row.user_id", "actor.id"))`;
  const recruiter = `allow.role("recruiter")`;
  const own = `allow.any(allow.role("recruiter"), allow.owner("user_id"))`;
  assert.deepEqual(build(recruiter, mine), [
    'application.mine never gives a row to the roles "manager", "candidate": its where reads Application.user_id',
  ]);
  // A rule that depends on the row may let the caller read it.
  assert.deepEqual(build(own, mine), []);

  // A forbid that always stops the role, and two fields that each stop it.
  assert.deepEqual(
    build(
      own,
      `view_("a.b", [e.gt("row.score", 3), e.notNull("row.note"), e.eq("row.text", "x")])`,
    ),
    [
      'a.b never gives a row to the role "manager": its where reads Application.note',
      'a.b never gives a row to the role "candidate": its where reads Application.note and Application.score',
    ],
  );
  // Each of these can give a row, or is said to be for somebody else.
  for (const where of [
    `[e.eq("actor.role", "recruiter"), e.eq("row.note", "x")]`,
    `e.in("actor.role", ["recruiter"])`,
    `e.or(e.eq("row.note", "x"), e.eq("row.text", "x"))`,
    `e.isNull("row.note")`,
    `e.given("param.q", e.eq("row.note", "param.q"))`,
  ]) {
    assert.deepEqual(
      build(own, `view_("a.b", ${where}, { params: { q: f.string().optional() } })`),
      [],
    );
  }
  // not(unknown) is unknown, and so is a comparison with two hidden fields.
  for (const where of [`e.not(e.eq("row.note", "x"))`, `e.neq("row.note", "row.text")`]) {
    assert.equal(build(own, `view_("a.b", ${where})`).length, 1, where);
  }

  // Through e.exists: a field of the related row, and the reference that leads to it.
  const people = (where: string, clients = '"web"') =>
    `view("user.some", { from: User, clients: [${clients}], where: ${where}, fields: ["name"] })`;
  const through = `e.exists("row.applications", "a", (a) => e.eq(a.text, "x"))`;
  assert.deepEqual(build(recruiter, people(through)), [
    'user.some never gives a row to the roles "manager", "candidate": its where reads Application.user_id',
  ]);
  assert.deepEqual(build(own, people(through)), []);
  assert.deepEqual(build(recruiter, people(`e.not(${through})`)), []);
  assert.deepEqual(
    build(own, people(`e.exists("row.applications", "a", (a) => e.eq(a.note, "x"))`)),
    [
      'user.some never gives a row to the roles "manager", "candidate": its where reads Application.note',
    ],
  );
  // A caller who can see no related row at all is not stopped by a field.
  assert.deepEqual(build(own, people(through, '"open"')), []);

  // With only totals there is always one row, and the numbers in it are zero.
  const totals = `totals: { n: { op: "count" } }`;
  const counted = (fields: string) =>
    `view_("application.count", e.eq("row.user_id", "actor.id"), { fields: [${fields}], ${totals} })`;
  const reads = 'to the roles "manager", "candidate": its where reads Application.user_id';
  assert.deepEqual(build(recruiter, counted("")), [
    `application.count always gives totals of zero ${reads}`,
  ]);
  assert.deepEqual(build(recruiter, counted('"text"')), [
    `application.count never gives a row ${reads}`,
  ]);
  const countedInside = `view("user.count", { from: User, clients: ["web"], fields: ["name"], include: { applications: { fields: [], where: e.eq("row.note", "x"), ${totals} } } })`;
  assert.deepEqual(build(own, countedInside), [
    'user.count.include.applications always gives totals of zero to the roles "manager", "candidate": its where reads Application.note',
  ]);

  // In an include, only those who get to it are named.
  const include = (where: string) =>
    `view("user.list", { from: User, clients: ["web", "open"], fields: ["name"], include: { applications: { fields: ["id"], where: ${where} } } })`;
  assert.deepEqual(build(recruiter, include(`e.eq("row.note", "x")`)), []);
  assert.deepEqual(build(own, include(`e.eq("row.note", "x")`)), [
    'user.list.include.applications never gives a row to the roles "manager", "candidate": its where reads Application.note',
  ]);
});

test("a caller who is not signed in is named too, and a role that gets rows elsewhere is not", () => {
  const file = spec(
    "anonymous.ts",
    `const Post = entity("Post", {
  fields: { text: f.string(), draft: f.bool(), hidden: f.bool() },
  visibility: {
    row: allow.public(),
    open: ["text"],
    fields: { draft: allow.authenticated(), hidden: allow.actorKind("agent") },
  },
});
export default defineService({
  service: { id: "posts", name: "Posts", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    bot: { label: "Bot", auth: "api_key", actor_kind: "agent" },
    open: { label: "Open", auth: "none", actor_kind: "anonymous" },
  },
  roles: ["member"],
  entities: [Post],
  views: [
    view("post.list", { from: Post, clients: ["web", "open"], where: e.eq("row.draft", false), fields: ["text"] }),
    view("post.hidden", { from: Post, clients: ["web", "bot"], where: e.eq("row.hidden", false), fields: ["text"] }),
  ],
  commands: [],
});
`,
  );
  const lines = advised(vard("build", file, "--out", "anonymous.json").err);
  assert.equal(lines.length, 1);
  assert.match(
    lines[0]!,
    /^post\.list never gives a row to callers who are not signed in: .*Post\.draft/,
  );
});

test("a field name without row. is warned about when it comes first", () => {
  const file = spec(
    "words.ts",
    `const Scan = entity("Scan", {
  fields: { receiver: f.string(), kind: f.string(), tags: f.string().array(), scan_id: f.ref("Scan").nullable() },
  relations: { scans: { target: "Scan", foreign_key: "scan_id" } },
  invariants: { named: e.neq("receiver", "row.kind") },
  visibility: {
    row: { permit: allow.authenticated(), forbid: forbid.where(e.eq("kind", "row.receiver")) },
    open: ["receiver", "kind", "tags", "scan_id"],
  },
});
SERVICE(
  entities: [Scan],
  views: [
    view("scan.list", {
      from: Scan,
      params: { q: f.string() },
      where: [
        e.contains("receiver", "param.q"),
        e.not(e.exists("row.scans", "s", (s) => e.eq("kind", s.receiver))),
        // None of these: the word is on the right, in a list, or the name of nothing.
        e.neq("row.kind", "receiver"),
        e.in("receiver", "row.tags"),
        e.neq("something", "row.kind"),
      ],
      fields: ["id"],
      include: { scans: { fields: ["id"], where: e.eq("q", "row.kind") } },
    }),
  ],
  commands: [
    command("scan.drop", {
      access: { permit: allow.authenticated(), forbid: forbid.where(e.eq("receiver", "input.name")) },
      input: { scan_id: f.ref(Scan), name: f.string() },
      errors: { Same: { status: 409, when: e.eq("name", "target.kind") } },
      target: { entity: Scan, by: "scan_id" },
      writes: [write.delete(Scan)],
    }),
  ],
)`,
  );
  const result = vard("build", file, "--out", "words.json");
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(
    advised(result.err).map((line) => {
      const [, where, write] = /^(\S+) compares the word .* write (.*?)\. To compare/.exec(line)!;
      return `${where}: ${write}`;
    }),
    [
      'Scan.visibility.row: "row.kind"',
      'Scan.invariants.named: "row.receiver"',
      'scan.list: "row.receiver"',
      "scan.list: s.kind without quotes",
      'scan.list.include.scans: "param.q"',
      'scan.drop.access: "target.receiver"',
      'scan.drop.errors.Same: "input.name"',
    ],
  );
});

test("an empty include and a path to sort by are told what to write", () => {
  const file = spec(
    "include.ts",
    `${PATIENT}SERVICE(
  entities: [Patient],
  views: [
    view("patient.list", {
      from: Patient,
      fields: ["name"],
      include: { created_by: { fields: [], include: { manager: { fields: ["name"] } } }, owner: { fields: [] } },
    }),
    view("patient.sorted", { from: Patient, fields: ["name"], sort_by: ["owner.name"] }),
  ],
  commands: [],
)`,
  );
  const { code, err } = vard("build", file, "--out", "include.json");
  assert.equal(code, 1);
  assert.match(
    err,
    /created_by\/fields\r?\n {2}.*\r?\n {2}In the spec: .*fields: \["manager_id"\]/,
  );
  assert.match(err, /owner\/fields\r?\n {2}.*\r?\n {2}In the spec: .*such as fields: \["id"\]/);
  assert.match(err, /sort_by\/0\r?\n {2}.*\r?\n {2}In the spec: Make the view from the entity/);
});
