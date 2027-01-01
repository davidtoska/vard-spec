#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

  vard --help
  vard --version

Exit codes: 0 = fine, 1 = a check failed, 2 = wrong use or a file that cannot be read.
`;

/** Wrong use or an unreadable file. Exit code 2. */
class UsageError extends Error {}

const LEVELS: Level[] = ["review", "breaking", "data", "info"];
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const print = (d: Diagnostic) => `${d.severity} ${d.code} ${d.path || "/"}\n  ${d.message}`;

/** What is at a JSON Pointer in the document. */
function lookup(doc: unknown, path: string): unknown {
  let here: any = doc;
  for (const key of path.split("/").slice(1)) {
    if (typeof here !== "object" || here === null) return undefined;
    here = here[key.replaceAll("~1", "/").replaceAll("~0", "~")];
  }
  return here;
}
const variable = (doc: unknown, path: string): string => {
  const found = lookup(doc, path) as { var?: unknown } | string | undefined;
  const name = typeof found === "object" && found !== null ? found.var : found;
  return typeof name === "string" ? name : "";
};

/**
 * The validator speaks the format, and the author wrote the language. Where the language has a
 * way to write what a message asks for, this names it. Only for output that people read: the
 * form of --json is locked.
 */
const HINTS: Record<string, (doc: unknown, path: string) => string | undefined> = {
  UNKNOWN_VARIABLE: (doc, path) => {
    const name = variable(doc, path);
    if (!path.startsWith("/commands/") || !name.startsWith("row.")) return undefined;
    const field = name.slice(4);
    return `In a command, the row is the target: write "target.${field}". A rule made with allow.where for visibility must be written again with "target." for a command.`;
  },
  OPTIONAL_PARAM_IN_FILTER: (doc, path) =>
    `Wrap the filter: e.given("${variable(doc, path) || "param.x"}", <the filter>). It then only counts when the param is sent.`,
  NULLABLE_IN_FORBID: (doc, path) => {
    const name = variable(doc, path) || "target.x";
    return `Write forbid.where(e.and(e.notNull("${name}"), <the comparison>)). For created_by_id, forbid.owner() without a field name writes this.`;
  },
  HIDDEN_FIELD: (doc, path) => {
    const name = lookup(doc, path);
    const field = typeof name === "string" && /^\w+$/.test(name) ? `"${name}"` : "the field";
    return `Add ${field} to open: [...] in the visibility of its entity, or give it a rule under fields: { ... }. This also holds for version, created_at, updated_at and created_by_id.`;
  },
  EXISTS_ALWAYS_TRUE: () =>
    'Write the rule of the parent again inside e.exists(...), seen from this row. A function that takes the path keeps it in one place: see "A child does not follow its parent" in docs/guide.md.',
};
/** A diagnostic as it is printed by build and check, with what to write in the language. */
function explain(d: Diagnostic, doc: unknown): string {
  const hint = Object.hasOwn(HINTS, d.code) ? HINTS[d.code]!(doc, d.path) : undefined;
  return hint ? `${print(d)}\n  In the spec: ${hint}` : print(d);
}

/** The first place in the stack that is in a file of the user: not this package, not Node.js. */
function placeOf(err: unknown): string | undefined {
  const own = dirname(fileURLToPath(import.meta.url)) + sep;
  const stack = err instanceof Error && typeof err.stack === "string" ? err.stack : "";
  for (const line of stack.split("\n")) {
    const found = /(file:\/\/[^\s()]+?):(\d+)(?::(\d+))?\)?$/.exec(line.trim());
    if (!found) continue;
    let file: string;
    try {
      file = fileURLToPath(found[1]!);
    } catch {
      continue;
    }
    if (file.startsWith(own) || file.includes(`${sep}node_modules${sep}`)) continue;
    return `${file}:${found[2]}${found[3] ? `:${found[3]}` : ""}`;
  }
  return undefined;
}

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
  let spec: { default?: any };
  try {
    spec = await import(pathToFileURL(path).href);
  } catch (err) {
    // The spec file threw while it was loaded. The message alone does not say where.
    const place = placeOf(err);
    throw new UsageError(place ? `${message(err)}\nat ${place}` : message(err));
  }
  if (!spec.default?.service) {
    throw new UsageError(`${path} must have "export default defineService({ ... })".`);
  }
  const doc = compile(spec.default);
  const { valid, errors, warnings } = validate(doc);
  for (const d of [...errors, ...warnings]) console.error(explain(d, doc));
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
  const doc = readDocument(path);
  const result = validate(doc);
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const d of [...result.errors, ...result.warnings]) console.log(explain(d, doc));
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
    // A message with several lines keeps them under each other.
    console.error(`vard: ${message(err).replaceAll("\n", "\n      ")}`);
    process.exitCode = 2;
  },
);
