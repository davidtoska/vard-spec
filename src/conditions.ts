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

/** A text such as "row.status" is a variable. Every other value is itself. */
export type OperandInput = Operand | Literal | Literal[];

const VARIABLE = /^(row|actor|input|target|param|request)\.[A-Za-z0-9_]+$/;

function operand(value: OperandInput): Operand {
  if (value === null || value === undefined) {
    throw new Error(`A condition cannot compare with ${value}. Use e.isNull(...).`);
  }
  if (typeof value === "object" && !Array.isArray(value)) return value;
  return typeof value === "string" && VARIABLE.test(value) ? { var: value } : { lit: value };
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
    const row = new Proxy<RelatedRow>(
      {},
      { get: (_, field) => ({ var: `${alias}.${String(field)}` }) },
    );
    return {
      op: "exists",
      root: path.slice(0, dot),
      relation: path.slice(dot + 1),
      alias,
      where: where(row),
    };
  },
};
