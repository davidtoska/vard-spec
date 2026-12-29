import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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

const vard = (...args: string[]) => {
  const run = spawnSync(process.execPath, [join(root, "src/cli.ts"), ...args], {
    cwd: dir,
    encoding: "utf8",
  });
  return { code: run.status, out: run.stdout, err: run.stderr };
};
const staff = join(root, "test/apps/staff.ts");

test("build, check and diff work together", () => {
  assert.equal(vard("build", staff, "--check").code, 2, "there is no file yet");
  assert.equal(vard("build", staff).code, 0);
  assert.equal(vard("build", staff, "--check").code, 0);
  assert.match(vard("check").out, /vard\.json is valid/);

  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: dir,
    });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "first");
  assert.match(vard("diff", "--base", "HEAD").out, /No changes/);

  const file = join(dir, "vard.json");
  const doc = JSON.parse(readFileSync(file, "utf8"));
  doc.commands["employee.updateProfile"].writes.Employee.update.push("salary");
  writeFileSync(file, JSON.stringify(doc));
  const found = vard("diff", "--base", "HEAD");
  assert.equal(found.code, 0);
  assert.match(found.out, /A person should approve this \(1\)[\s\S]*Can now change "salary"/);
  assert.equal(vard("diff", "--base", "HEAD", "--fail-on", "breaking").code, 0);
  assert.equal(vard("diff", "--base", "HEAD", "--fail-on", "review,breaking").code, 1);
  assert.equal(
    JSON.parse(vard("diff", "--base", "HEAD", "--json").out).changes[0].code,
    "WRITE_ADDED",
  );
  assert.equal(vard("build", staff, "--check").code, 1, "the file was changed by hand");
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
    ["diff", "--base", "--output=x", "vard.json"],
    ["diff", "a", "b", "--fail-on", "reviews"],
  ]) {
    const result = vard(...args);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.err, /^vard: /);
  }
  assert.match(vard("--help").out, /vard build/);
  assert.match(vard("--version").out, /^\d+\.\d+\.\d+/);
});
