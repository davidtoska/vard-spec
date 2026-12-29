import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validate } from "vard-format";
import { CHANGE_CODES } from "../src/diff.ts";
import { compile } from "../src/index.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n");
const examples = (path: string) =>
  [...read(path).matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1]!);
// Inside the package, so that the examples can import it by its own name.
const dir = mkdtempSync(join(root, "test", "docs-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const PRELUDE = `
import { allow, choiceSet, command, defineService, e, entity, enumType, event, f, forbid, hasMany, port, view, write } from "vard-spec";
const Status = enumType("Status", ["todo"]);
const category = choiceSet("category", { managed_by_roles: ["admin"] });
const Task = entity("Task", {
  fields: { title: f.string(), status: f.enum(Status), due_on: f.date(), assignee_id: f.ref("User") },
  visibility: { row: allow.public() },
});
`;

test("the code in the documentation works", async () => {
  const readme = examples("README.md");
  assert.equal(readme.length, 1);
  writeFileSync(join(dir, "readme.ts"), readme[0]!);
  const blocks = examples("docs/guide.md").map((code) =>
    code.startsWith("access:") ? `void {${code}};` : `{\n${code}}`,
  );
  writeFileSync(join(dir, "guide.ts"), PRELUDE + blocks.join("\n"));
  writeFileSync(join(dir, "tsconfig.json"), '{"extends":"../../tsconfig.json","include":["."]}');
  execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", dir], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  const load = (file: string) => import(pathToFileURL(join(dir, file)).href);
  assert.deepEqual(validate(compile((await load("readme.ts")).default)), {
    valid: true,
    errors: [],
    warnings: [],
  });
  await load("guide.ts");
});

test("every change code is explained, and only those", () => {
  const explained = [...read("docs/diff.md").matchAll(/^\| `([A-Z_]+)` \|/gm)].map((m) => m[1]!);
  assert.deepEqual(explained.toSorted(), CHANGE_CODES.toSorted());
});
