import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validate } from "vard-format";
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
