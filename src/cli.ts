#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type Diagnostic, type VardDocument, validate } from "vard-format";
import { compile } from "./compile.ts";
import { type Change, diff, type Level } from "./diff.ts";

const HELP = `vard: write a vard/1 backend in TypeScript

  vard build [service.vard.ts] [--out vard.json] [--check]
      Turns the spec into a checked vard/1 document.
      --check writes nothing, and fails if the file is not up to date.

  vard check [vard.json] [--json]
      Checks a document against the standard.

  vard diff <old.json> <new.json> [--fail-on review,breaking,data] [--json]
      Shows what a change means: who can do more, what breaks, what happens to data.
      Use - as one of the files to read it from what is piped in.

Exit codes: 0 = fine, 1 = a check failed, 2 = wrong use or a file that cannot be read.
`;

/** Wrong use or an unreadable file. Exit code 2. */
class UsageError extends Error {}

const LEVELS: Level[] = ["review", "breaking", "data", "info"];
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const print = (d: Diagnostic) => `${d.severity} ${d.code} ${d.path || "/"}\n  ${d.message}`;

function parse(text: string, name: string): unknown {
  try {
    // Some shells put a byte order mark first.
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new UsageError(`${name} is not JSON: ${message(err)}`);
  }
}
function read(path: string | 0): string {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    throw new UsageError(`Cannot read ${path || "the input"}: ${message(err)}`);
  }
}
/** A document from a file, or from what is piped in when the name is "-". */
function readDocument(path: string): unknown {
  const [text, name] = path === "-" ? [read(0), "The input"] : [read(path), path];
  return parse(text, name);
}
function valid(doc: unknown, name: string): VardDocument {
  const { errors } = validate(doc);
  if (errors.length === 0) return doc as VardDocument;
  throw new UsageError(`${name} is not a valid document.\n${errors.map(print).join("\n")}`);
}

async function build(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { out: { type: "string", default: "vard.json" }, check: { type: "boolean" } },
  });
  only(positionals, 1);
  const path = resolve(positionals[0] ?? "service.vard.ts");
  read(path);
  const spec = (await import(pathToFileURL(path).href)) as { default?: any };
  if (!spec.default?.service) {
    throw new UsageError(`${path} must have "export default defineService({ ... })".`);
  }
  const doc = compile(spec.default);
  const { valid, errors, warnings } = validate(doc);
  for (const d of [...errors, ...warnings]) console.error(print(d));
  if (!valid) return 1;

  const text = `${JSON.stringify(doc, null, 2)}\n`;
  if (values.check) {
    const current = read(values.out).replaceAll("\r\n", "\n");
    if (current === text) return 0;
    console.error(`${values.out} is not up to date. Run vard build.`);
    return 1;
  }
  mkdirSync(dirname(resolve(values.out)), { recursive: true });
  writeFileSync(values.out, text);
  console.log(`Wrote ${values.out}`);
  return 0;
}

function check(args: string[]): number {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { json: { type: "boolean" } },
  });
  only(positionals, 1);
  const path = positionals[0] ?? "vard.json";
  const result = validate(readDocument(path));
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const d of [...result.errors, ...result.warnings]) console.log(print(d));
    if (result.valid) console.log(`${path} is valid.`);
  }
  return result.valid ? 0 : 1;
}

function compareFiles(args: string[]): number {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "fail-on": { type: "string", default: "" },
      json: { type: "boolean" },
    },
  });
  const failOn = values["fail-on"].split(",").filter(Boolean);
  const wrong = failOn.find((level) => !LEVELS.includes(level as Level));
  if (wrong) throw new UsageError(`--fail-on takes ${LEVELS.join(", ")}, not "${wrong}".`);

  only(positionals, 2);
  const [oldPath, newPath] = positionals;
  if (!oldPath || !newPath) throw new UsageError("Give the old document and the new one.");
  if (oldPath === "-" && newPath === "-") throw new UsageError("Only one of them can be piped in.");
  const before = valid(readDocument(oldPath), "The old document");
  const after = valid(readDocument(newPath), "The new document");
  const changes = diff(before, after);
  if (values.json) console.log(JSON.stringify({ changes }, null, 2));
  else printChanges(changes);
  return changes.some((c) => failOn.includes(c.level)) ? 1 : 0;
}

const TITLES: Record<Level, string> = {
  review: "Someone may see or do more. A person should approve this",
  breaking: "Existing clients may stop working",
  data: "Stored data needs attention",
  info: "Other changes",
};
function printChanges(changes: Change[]): void {
  if (changes.length === 0) console.log("No changes.");
  for (const level of LEVELS) {
    const found = changes.filter((c) => c.level === level);
    if (found.length === 0) continue;
    console.log(`${TITLES[level]} (${found.length})`);
    for (const c of found) {
      console.log(`  ${c.code} ${c.path}\n    ${c.message.replaceAll("\n", "\n      ")}`);
    }
  }
}

function only(positionals: string[], count: number): void {
  if (positionals.length > count)
    throw new UsageError(`Unexpected argument: ${positionals[count]}`);
}

async function main([command, ...args]: string[]): Promise<number> {
  if (!command || command === "help" || args.includes("--help") || /^(-h|--help)$/.test(command)) {
    console.log(HELP);
    return 0;
  }
  if (command === "--version") {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    console.log(pkg.version);
    return 0;
  }
  if (command === "build") return build(args);
  if (command === "check") return check(args);
  if (command === "diff") return compareFiles(args);
  throw new UsageError(`There is no command "${command}". Run vard --help.`);
}

// process.exit() would cut off long output when it goes to a pipe.
main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`vard: ${message(err)}`);
    process.exitCode = 2;
  },
);
