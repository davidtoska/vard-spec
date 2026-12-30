import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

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
