import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validate } from "vard-format";
import { advice } from "../src/advice.ts";
import { CHANGE_CODES } from "../src/diff.ts";
import { allow, compile, diff } from "../src/index.ts";
import { toPolicy } from "../src/policy.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n");
const examples = (path: string) =>
  [...read(path).matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1]!);
// Inside the package, so that the examples can import it by its own name.
const dir = mkdtempSync(join(root, "test", "docs-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const PRELUDE = `
import { allow, choiceSet, command, compile, defineService, diff, e, entity, enumType, event, f, forbid, hasMany, port, view, write } from "vard-spec";
const Status = enumType("Status", ["todo"]);
const category = choiceSet("category", { managed_by_roles: ["admin"] });
const Task = entity("Task", {
  fields: { title: f.string(), status: f.enum(Status), due_on: f.date(), assignee_id: f.ref("User") },
  visibility: { row: allow.public() },
});
`;

test("the code in the documentation works", async () => {
  const specs = { "readme.ts": "README.md", "start.ts": "docs/getting-started.md" };
  for (const [file, path] of Object.entries(specs)) {
    const found = examples(path);
    assert.equal(found.length, 1);
    writeFileSync(join(dir, file), found[0]!);
  }
  const blocks = examples("docs/guide.md").map((code) =>
    code.startsWith("access:") ? `void {${code}};` : `{\n${code}}`,
  );
  writeFileSync(join(dir, "guide.ts"), PRELUDE + blocks.join("\n"));
  writeFileSync(join(dir, "tsconfig.json"), '{"extends":"../../tsconfig.json","include":["."]}');
  execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", dir], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  const load = (file: string) => import(pathToFileURL(join(dir, file)).href);
  for (const file of Object.keys(specs)) {
    const result = validate(compile((await load(file)).default));
    assert.deepEqual(result, { valid: true, errors: [], warnings: [] });
  }

  // What the page for getting started says about the change to it.
  const { default: before } = await load("start.ts");
  const after = structuredClone(compile(before));
  after.roles.push("admin");
  after.entities.Note.visibility.row = toPolicy(
    allow.any(allow.owner(), allow.role("admin")),
    "row",
    "",
  );
  const codes = diff(compile(before), after).map((c) => `  ${c.code} ${c.path}\n`);
  assert.ok(read("docs/getting-started.md").includes(`this (2)\n${codes.join("")}\`\`\``));
  await load("guide.ts");
});

/** The recipes that are whole enough to be a service, and what each needs beside it. */
const RECIPES: Record<string, string> = {
  "## Enums and choice sets": "",
  "### Several values as rows of their own": "",
  "### Sorting by a field of a related row": `
    entity("Class", { fields: { name: f.string() }, visibility: { row: allow.authenticated() } });
    entity("Enrollment", {
      fields: { class_id: f.ref("Class"), student_id: f.ref("User") },
      visibility: { row: allow.authenticated(), open: ["class_id", "student_id"] },
    });`,
  "### A rule that reads the caller's own row": "",
  "### Two bookings may not overlap": "",
  "### Lines are entered one at a time": "",
  "### A filter on a field the caller may not read": "",
};

test("the recipes in the guide are valid, and only the wrong one is warned about", async () => {
  const guide = read("docs/guide.md");
  for (const [index, [heading, extra]] of Object.entries(RECIPES).entries()) {
    const start = guide.indexOf(`\n${heading}\n`);
    assert.ok(start >= 0, heading);
    const rest = guide.slice(start + heading.length + 2);
    const end = rest.search(/\n#{2,3} /);
    const blocks = [...rest.slice(0, end).matchAll(/```ts\n([\s\S]*?)```/g)];
    assert.ok(blocks.length > 0, heading);
    const file = join(dir, `recipe-${index}.ts`);
    writeFileSync(
      file,
      `import * as v from "vard-spec";
const { allow, e, f, forbid, hasMany, write } = v;
const made: any[] = [];
const keep = (make: any): any => (...args: any[]) => {
  const item = make(...args);
  made.push(item);
  return item;
};
const [entity, view, command, enumType, choiceSet] = [v.entity, v.view, v.command, v.enumType, v.choiceSet].map(keep);
${blocks.map((block) => `{\n${block[1]}}`).join("\n")}
{${extra}}
const of = (kind: string) => made.filter((item) => item.__kind === kind);
export default v.defineService({
  service: { id: "recipe", name: "Recipe", version: "1.0.0" },
  clients: { web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true } },
  roles: ["admin", "approver", "candidate", "hr", "recruiter"],
  types: of("enum"),
  choice_sets: of("choice_set"),
  entities: of("entity"),
  views: of("view"),
  commands: of("command"),
});
`,
    );
    const doc = compile((await import(pathToFileURL(file).href)).default);
    assert.deepEqual(validate(doc), { valid: true, errors: [], warnings: [] }, heading);
    const wrong = heading.startsWith("### A filter");
    assert.equal(advice(doc).length, wrong ? 1 : 0, advice(doc).join("\n"));
    if (wrong) assert.match(advice(doc)[0]!, /^application\.mine never gives .*"candidate"/);
  }
});

test("the version is the same as the format's", () => {
  const { version, dependencies } = JSON.parse(read("package.json"));
  assert.equal(JSON.parse(read("node_modules/vard-format/package.json")).version, version);
  assert.ok(dependencies["vard-format"].endsWith(version), dependencies["vard-format"]);
  assert.ok(read("README.md").includes(`Status: ${version},`));
  assert.ok(read("docs/getting-started.md").includes(`vard-spec#v${version}\n`));
  assert.ok(read("CHANGELOG.md").includes(`\n## ${version} (`));
});

test("links in the documentation lead somewhere", () => {
  const docs = readdirSync(join(root, "docs")).map((file) => `docs/${file}`);
  for (const from of ["README.md", "CHANGELOG.md", "AGENTS.md", ...docs]) {
    for (const [, link] of read(from).matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const [path, anchor] = link!.split("#");
      const target = path ? join(dirname(from), path) : from;
      const anchors = [...read(target).matchAll(/^#+ (.+)$/gm)].map((m) =>
        m[1]!
          .toLowerCase()
          .replace(/[^\p{L}\p{N} _-]/gu, "")
          .replaceAll(" ", "-"),
      );
      if (anchor) assert.ok(anchors.includes(anchor), `${from}: ${link}`);
    }
  }
});

test("every change code is explained, and only those", () => {
  const explained = [...read("docs/diff.md").matchAll(/^\| `([A-Z_]+)` \|/gm)].map((m) => m[1]!);
  assert.deepEqual(explained.toSorted(), CHANGE_CODES.toSorted());
});
