import type { EntityRef, Named } from "./builders.ts";
import type { Operand } from "./conditions.ts";
import { refName, remember } from "./refs.ts";

export type OnDelete = "restrict" | "cascade" | "set_null";
export type FieldKind = "text" | "number" | "decimal" | "ref" | "other";
type Limit<K> = K extends "decimal" ? string : number;

/** What the field becomes in vard.json. `target` is the entity of f.ref(). @internal */
export interface FieldData {
  type: string;
  target?: string;
  [key: string]: unknown;
}

/** A field. Every method returns a new one, so a field can be shared and adjusted. */
export class Field<K extends FieldKind = FieldKind> {
  readonly __kind = "field";
  declare readonly __field?: K;
  /** @internal */
  readonly data: FieldData;

  /** @internal */
  constructor(data: FieldData) {
    this.data = data;
  }

  #with(patch: Record<string, unknown>): Field<K> {
    // A copy still knows which entity, enum or choice set it was made from.
    return remember(new Field<K>({ ...this.data, ...patch }), this);
  }
  #limit(patch: Record<string, unknown>): Field<K> {
    return this.#with({ constraints: { ...(this.data.constraints as object), ...patch } });
  }

  /** The value may be null. */
  nullable(): Field<K> {
    return this.#with({ nullable: true });
  }
  /** The key may be left out. Only for params, inputs, outputs and payloads. */
  optional(): Field<K> {
    return this.#with({ optional: true });
  }
  /** A list of values. A stored list is never null, and starts empty. */
  array(): Field<K> {
    return this.#with({ array: true });
  }
  /** No two rows have the same value. Only for entity fields. */
  unique(): Field<K> {
    return this.#with({ unique: true });
  }
  /**
   * A fixed value, or what it is at the time of the request: "request.today" or e.today(14) on a
   * date, and "request.now" on a timestamp. On other types those texts are values.
   */
  default(value: string | number | boolean | Operand): Field<K> {
    if (typeof value === "object" && value !== null) {
      return this.#with({ default: "lit" in value ? value.lit : value });
    }
    // Neither text can be a date or a timestamp, so nothing that was a value is changed.
    const variable =
      (this.data.type === "date" || this.data.type === "timestamp") &&
      (value === "request.today" || value === "request.now");
    return this.#with({ default: variable ? { var: value } : value });
  }
  /** Text for people. API clients may see it. */
  describe(description: string): Field<K> {
    return this.#with({ description });
  }
  length(this: Field<"text">, min: number, max?: number): Field<"text"> {
    return this.#limit(max === undefined ? { min_len: min } : { min_len: min, max_len: max });
  }
  maxLength(this: Field<"text">, max: number): Field<"text"> {
    return this.#limit({ max_len: max });
  }
  /** An I-Regexp (RFC 9485) that the whole value must match. */
  pattern(this: Field<"text">, pattern: string): Field<"text"> {
    return this.#limit({ pattern });
  }
  min<N extends "number" | "decimal">(this: Field<N>, value: Limit<N>): Field<N> {
    return this.#limit({ min: value });
  }
  max<N extends "number" | "decimal">(this: Field<N>, value: Limit<N>): Field<N> {
    return this.#limit({ max: value });
  }
  /** What happens to this row when the row it refers to is deleted. Default "restrict". */
  onDelete(this: Field<"ref">, action: OnDelete): Field<"ref"> {
    return this.#with({ on_delete: action });
  }
}

const text = (type: string) => new Field<"text">({ type });
const other = (type: string) => new Field<"other">({ type });

export const f = {
  uuid: () => other("uuid"),
  string: () => text("string"),
  email: () => text("email"),
  int: () => new Field<"number">({ type: "int" }),
  float: () => new Field<"number">({ type: "float" }),
  /** An exact number with a fixed number of decimals. Its values are texts: "12.50". */
  decimal: (scale: number) => new Field<"decimal">({ type: "decimal", scale }),
  bool: () => other("bool"),
  /** A day without time or time zone. */
  date: () => other("date"),
  timestamp: () => other("timestamp"),
  json: () => other("json"),
  file: (file: { accept: readonly string[]; max_bytes: number }) =>
    new Field<"other">({ type: "file", file }),
  enum: (type: Named<"enum"> | string) => {
    if (Array.isArray(type)) {
      throw new Error(
        'f.enum() takes an enum, not a list of values. Define it first: const Kind = enumType("Kind", ["a", "b"]). Then write f.enum(Kind), and list Kind in types of defineService.',
      );
    }
    return remember(other(refName(type, "f.enum()")), type);
  },
  /** The id of a row. On an entity the field name must end in _id, and gives a relation. */
  ref: (entity: EntityRef | string) =>
    remember(new Field<"ref">({ type: "uuid", target: refName(entity, "f.ref()") }), entity),
  /** The id of an option in a choice set. */
  choice: (set: Named<"choice_set"> | string) =>
    remember(new Field<"other">({ type: "uuid", choice_set: refName(set, "f.choice()") }), set),
};
