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
  assert.equal(vard("build", "--help").out, help);
  assert.equal(vard("-h").out, help);
});
