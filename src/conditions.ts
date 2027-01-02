/** See chapter 2 of vard-format. */
export type Literal = string | number | boolean;
export type Operand = { var: string } | { lit: Literal | Literal[] };
export type Condition =
  | { lit: boolean }
  | { op: "and" | "or"; args: Condition[] }
  | { op: "not"; arg: Condition }
  | { op: "is_null"; arg: Operand }
  | { op: CompareOp; left: Operand; right: Operand }
  | { op: "exists"; root: string; relation: string; alias: string; where: Condition };
export type CompareOp =
  "eq" | "neq" | "lt" | "lte" | "gt" | "gte" | "in" | "contains" | "starts_with";

/** The fields of a related row, as variables: `peer.user_id`. Names are checked by vard build. */
export type RelatedRow = Record<string, any>;

/**
 * A text such as "row.status" is a variable. Every other value is itself. A text that is written
 * as a path and is not a variable, such as "row.depot.code" or "params.q", is refused: see
 * notAVariable().
 */
export type OperandInput = Operand | Literal | Literal[];

const ROOTS = ["actor", "request", "input", "target", "row", "param"];
const VARIABLE = /^(row|actor|input|target|param|request)\.[A-Za-z0-9_]+$/;
/** Words with dots between them, as a variable is written. */
const PATH = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/;
/** The aliases of the e.exists(...) calls that are being written right now, the outer one first. */
const aliases: string[] = [];

/** The root that was most likely meant by a word that is nearly one: "params", "Row", "user". */
function nearRoot(word: string): string | undefined {
  if (ROOTS.includes(word)) return undefined;
  const lower = word.toLowerCase();
  if (lower === "user") return "actor";
  return ROOTS.find((root) => lower === root || lower === `${root}s`);
}

/**
 * Why a text that is written as a path is not a variable, or undefined when it is one or is
 * plainly a value. Such a text used to become a fixed value without a word, and a rule that
 * compared with it stopped nobody. The one who means the text writes e.lit(...).
 */
function notAVariable(text: string): string | undefined {
  if (!PATH.test(text)) return undefined;
  const parts = text.split(".");
  const root = parts[0]!;
  const field = parts.at(-1)!;
  const known = ROOTS.includes(root);
  const alias = !known && aliases.includes(root);
  if (known && parts.length === 2) return undefined;
  const taken = "It would be taken as a fixed text, and compared as these words.";
  const meant = `If you mean the text itself, write e.lit("${text}").`;
  if (alias && parts.length === 2) {
    return `"${text}" is written as a text inside e.exists(..., "${root}", ...), and is not a variable there. ${taken} To read the field of the related row, use the argument of the function: (${root}) => ... ${root}.${field}, or write e.var("${text}"). ${meant}`;
  }
  if (known || alias) {
    const path = parts.slice(0, -1).join(".");
    const name = parts.at(-2)!;
    const how =
      root === "row" || root === "target" || alias
        ? ` To read a field of a related row, write e.exists("${path}", "${name}", (${name}) => e.eq(${name}.${field}, ...)).`
        : "";
    return `"${text}" is not a variable: a variable has one dot, as in "${root}.${root === "actor" ? "id" : root === "request" ? "now" : "status"}". ${taken}${how} ${meant}`;
  }
  const near = nearRoot(root);
  if (!near) return undefined;
  const fix =
    root.toLowerCase() === "user"
      ? 'The caller is "actor": actor.id, actor.role and actor.kind.'
      : `Did you mean "${[near, ...parts.slice(1)].join(".")}"?`;
  return `"${text}" is not a variable: it starts with "${root}", and a variable starts with ${ROOTS.slice(0, -1).join(", ")} or ${ROOTS.at(-1)}. ${fix} ${taken} ${meant}`;
}

function refuse(value: unknown, more = ""): void {
  const mistake = typeof value === "string" ? notAVariable(value) : undefined;
  if (mistake) throw new Error(mistake + more);
}

function operand(value: OperandInput): Operand {
  if (value === undefined) {
    throw new Error(
      "A condition got undefined where a value goes. A related row only has its own fields: to read p.company.name, write an e.exists inside the first one. To ask if something is empty, use e.isNull(...).",
    );
  }
  if (value === null) {
    throw new Error(`A condition cannot compare with ${value}. Use e.isNull(...).`);
  }
  if (Array.isArray(value)) {
    // A list is always values, also "row.status". What is refused alone is refused in a list.
    for (const item of value) refuse(item, " In a list, wrap the whole list: e.lit([...]).");
    return { lit: value };
  }
  if (typeof value === "object") return value;
  if (typeof value !== "string") return { lit: value };
  if (VARIABLE.test(value)) return { var: value };
  refuse(value);
  return { lit: value };
}

const compare =
  (op: CompareOp) =>
  (left: OperandInput, right: OperandInput): Condition => ({
    op,
    left: operand(left),
    right: operand(right),
  });

const all = (op: "and" | "or", args: Condition[]): Condition => {
  if (args.length === 0) throw new Error(`e.${op}() needs at least one condition.`);
  return args.length === 1 ? args[0]! : { op, args };
};

const isNull = (value: OperandInput): Condition => ({ op: "is_null", arg: operand(value) });
const not = (arg: Condition): Condition => ({ op: "not", arg });

export const e = {
  /** A fixed value, for a text that looks like a variable. */
  lit: (lit: Literal | Literal[]): Operand => ({ lit }),
  var: (path: string): Operand => ({ var: path }),
  always: (): Condition => ({ lit: true }),
  eq: compare("eq"),
  neq: compare("neq"),
  lt: compare("lt"),
  lte: compare("lte"),
  gt: compare("gt"),
  gte: compare("gte"),
  in: compare("in"),
  contains: compare("contains"),
  startsWith: compare("starts_with"),
  and: (...args: Condition[]) => all("and", args),
  or: (...args: Condition[]) => all("or", args),
  not,
  isNull,
  notNull: (value: OperandInput) => not(isNull(value)),
  /** A filter that only counts when the caller sends the param: e.given("param.status", ...). */
  given: (param: string, condition: Condition) => all("or", [isNull(param), condition]),
  /**
   * True when at least one related row fits.
   * e.exists("row.department.employees", "peer", (peer) => e.eq(peer.user_id, "actor.id"))
   */
  exists(path: string, alias: string, where: (row: RelatedRow) => Condition): Condition {
    const dot = path.indexOf(".");
    if (dot < 1) {
      throw new Error(
        `e.exists("${path}") must start with row, target or an alias: "row.${path}".`,
      );
    }
    if (typeof where !== "function") {
      throw new Error(
        `e.exists("${path}", ...) takes three values: the path, a name for the related row, and a function that gives the condition. e.exists("${path}", "x", (x) => e.eq(x.status, "open"))`,
      );
    }
    const row = new Proxy<RelatedRow>(
      {},
      { get: (_, field) => ({ var: `${alias}.${String(field)}` }) },
    );
    // While the function runs, a text that starts with the alias is known to be meant as a variable.
    aliases.push(alias);
    try {
      return {
        op: "exists",
        root: path.slice(0, dot),
        relation: path.slice(dot + 1),
        alias,
        where: where(row),
      };
    } finally {
      aliases.pop();
    }
  },
};
