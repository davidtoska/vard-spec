import type { Condition } from "./conditions.ts";
import type { Field } from "./fields.ts";
import type { PolicyInput } from "./policy.ts";
import { noteDefined, refName, remember } from "./refs.ts";

export type Fields = Record<string, Field>;
export type SystemField = "id" | "created_at" | "updated_at" | "version" | "created_by_id";
type FieldName<F> = (keyof F & string) | SystemField;
/** Without the fields that are known not to be numbers. A float and a list are not told apart. */
type NumberName<F extends Fields> =
  | { [K in keyof F & string]: F[K] extends Field<"text" | "ref" | "other"> ? never : K }[keyof F &
      string]
  | "version";

export interface Named<Kind extends string> {
  readonly __kind: Kind;
  readonly name: string;
}
interface Definition<Kind extends string, Def> extends Named<Kind> {
  readonly def: Def;
}
const define = <Kind extends string, Def>(kind: Kind, name: string, def: Def) =>
  ({ __kind: kind, name, def }) as const;

// ── Entities ────────────────────────────────────────────────────────────────────────────────────

export interface EntityInput<F extends Fields = Fields> {
  description?: string;
  /** false leaves out created_by_id. */
  track_creator?: boolean;
  fields: F;
  /** Rows of another entity that refer to this one, from hasMany(). */
  relations?: Record<string, HasMany>;
  indexes?: readonly { fields: readonly FieldName<F>[]; unique?: boolean }[];
  invariants?: Record<string, Condition>;
  /** The only place that says who may read. A field in neither `open` nor `fields` is hidden. */
  visibility: {
    row: PolicyInput;
    open?: readonly Exclude<FieldName<F>, "id">[];
    fields?: { [K in Exclude<FieldName<F>, "id">]?: PolicyInput };
  };
}
export interface EntityRef<F extends Fields = any> extends Named<"entity"> {
  /** Reuse a field with its limits: `salary: Employee.fields.salary`. */
  readonly fields: F;
  readonly def: EntityInput<any>;
}
export interface HasMany {
  target: EntityRef | string;
  foreign_key: string;
}

export function entity<F extends Fields>(name: string, def: EntityInput<F>): EntityRef<F> {
  return noteDefined({ ...define("entity", name, def), fields: def.fields });
}
export const hasMany = (target: EntityRef | string, foreign_key: string): HasMany => ({
  target,
  foreign_key,
});

// ── Types and choice sets ───────────────────────────────────────────────────────────────────────

export type EnumRef = Definition<"enum", { values: readonly string[]; description?: string }>;
export function enumType(
  name: string,
  values: readonly string[],
  options: { description?: string } = {},
): EnumRef {
  return noteDefined(define("enum", name, { ...options, values }));
}

export interface ChoiceSetInput {
  description?: string;
  /** What the set starts with. An option that is there already is never changed by this. */
  options?: readonly { key: string; label: string; color?: string }[];
  /** Left out: the clients with default_exposed. */
  clients?: readonly string[];
  managed_by_roles: readonly string[];
}
export type ChoiceSetRef = Definition<"choice_set", ChoiceSetInput>;
export const choiceSet = (name: string, def: ChoiceSetInput): ChoiceSetRef =>
  noteDefined(define("choice_set", name, def));

// ── Views ───────────────────────────────────────────────────────────────────────────────────────

/** A number made of many rows. The rows with the same values in `fields` are one group. */
export type Total<F extends Fields> = { op: "count" } | { op: "sum"; field: NumberName<F> };
export interface IncludeInput {
  /** Empty only together with `totals`: then everything is one group. */
  fields: readonly string[];
  /** Only for a relation made with hasMany(). */
  totals?: Record<string, { op: "count" } | { op: "sum"; field: string }>;
  where?: Condition | readonly Condition[];
  include?: Record<string, IncludeInput>;
  sort_by?: readonly { field: string; dir: "asc" | "desc" }[];
  limit?: number;
}
export interface ViewInput<F extends Fields = Fields, T extends string = never> {
  description?: string;
  from: EntityRef<F> | string;
  /** Left out: the clients with default_exposed. */
  clients?: readonly string[];
  params?: Fields;
  /** Every condition in a list must hold. */
  where?: Condition | readonly Condition[];
  /** Empty only together with `totals`: then everything is one group. */
  fields: readonly FieldName<F>[];
  totals?: { [K in T]: Total<F> };
  include?: Record<string, IncludeInput>;
  /** Fields and totals. NoInfer keeps a name that is in neither an error. */
  sort_by?: readonly (FieldName<F> | NoInfer<T>)[];
  count?: boolean;
  default_limit?: number;
  max_limit?: number;
}
export type ViewRef = Definition<"view", ViewInput<any, any>>;
export const view = <F extends Fields = Fields, T extends string = never>(
  name: string,
  def: ViewInput<F, T>,
): ViewRef => noteDefined(define("view", name, def));

// ── Commands ────────────────────────────────────────────────────────────────────────────────────

export interface Write {
  readonly entity: string;
  readonly create?: readonly string[];
  readonly update?: readonly string[];
  readonly delete?: true;
}
type Writable<F> = Exclude<keyof F & string, SystemField>;

/** What a handler may change. Everything else is refused. */
export const write = {
  /** New rows, with the fields they may be given. */
  create: <F extends Fields>(entity: EntityRef<F> | string, ...create: Writable<F>[]): Write =>
    remember({ entity: refName(entity, "write.create()"), create }, entity),
  update: <F extends Fields>(entity: EntityRef<F> | string, ...update: Writable<F>[]): Write =>
    remember({ entity: refName(entity, "write.update()"), update }, entity),
  delete: (entity: EntityRef | string): Write =>
    remember({ entity: refName(entity, "write.delete()"), delete: true as const }, entity),
};

export interface CommandInput {
  description?: string;
  access: PolicyInput;
  /** Left out: the clients with default_exposed. */
  clients?: readonly string[];
  /** Default "optional". */
  idempotency?: "none" | "optional" | "required";
  input?: Fields;
  output?: Fields;
  /**
   * The command's own error codes, each with a status. With `when`, the service stops the command
   * with that code itself, before the handler, when the condition is true or unknown. 502, 503
   * and 504 are for an outside service that fails, and cannot have a `when`.
   */
  errors?: Record<string, number | { status: number; when: Condition }>;
  target?: {
    entity: EntityRef | string;
    /** The input that finds the row. */
    by: string;
    field?: string;
    /** Adds the input expected_version. */
    check_version?: boolean;
    allow_hidden?: boolean;
  };
  reads?: readonly (EntityRef | string)[];
  writes?: readonly Write[];
  emits?: readonly (EventRef | string)[];
  uses_ports?: readonly (PortRef | string)[];
}
export type CommandRef = Definition<"command", CommandInput>;
export const command = (name: string, def: CommandInput): CommandRef =>
  noteDefined(define("command", name, def));

// ── Events and ports ────────────────────────────────────────────────────────────────────────────

export type EventRef = Definition<"event", { description?: string; payload: Fields }>;
export const event = (name: string, def: EventRef["def"]): EventRef =>
  noteDefined(define("event", name, def));

export interface PortInput {
  description?: string;
  methods: Record<string, { description?: string; input: Fields; output: Fields }>;
}
export type PortRef = Definition<"port", PortInput>;
export const port = (name: string, def: PortInput): PortRef =>
  noteDefined(define("port", name, def));

// ── Service ─────────────────────────────────────────────────────────────────────────────────────

export interface ClientInput {
  label: string;
  auth: "session" | "bearer" | "api_key" | "none";
  actor_kind: "user" | "service" | "agent" | "anonymous";
  /** Gets everything that does not list its clients. Only for actor_kind "user". */
  default_exposed?: boolean;
}
export interface ServiceInput {
  service: {
    id: string;
    name: string;
    version: string;
    description?: string;
    /** A name such as "Europe/Oslo". Decides which day "request.today" is. */
    time_zone?: string;
  };
  clients: Record<string, ClientInput>;
  roles: readonly string[];
  types?: readonly EnumRef[];
  choice_sets?: readonly ChoiceSetRef[];
  /** Without a "User" here, a simple one with name and email is added. */
  entities: readonly EntityRef[];
  views: readonly ViewRef[];
  commands: readonly CommandRef[];
  events?: readonly EventRef[];
  ports?: readonly PortRef[];
  extensions?: Record<string, unknown>;
}
export const defineService = (def: ServiceInput): ServiceInput => def;
