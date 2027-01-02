# Guide

A spec is a TypeScript file that ends with `export default defineService({ ... })`. What each part means is defined in [the format](https://github.com/davidtoska/vard-format/blob/main/spec/1-format.md). This guide shows how to write it.

Things refer to each other as objects (`from: Employee`) or by name (`from: "Employee"`). Use the name when the other one is defined further down. With objects, your editor suggests field names and marks wrong ones.

## Fields

| Field | Methods of its own |
|---|---|
| `f.string()`, `f.email()` | `.length(min, max)`, `.length(min)`, `.maxLength(max)`, `.pattern("[a-z]+")` |
| `f.int()`, `f.float()` | `.min(1)`, `.max(5)` |
| `f.decimal(2)` | `.min("0")`, `.max("1000.50")`. Limits are texts, see [decimals](#decimals) |
| `f.bool()`, `f.uuid()`, `f.json()` | |
| `f.date()` | A day, as the text `"2026-05-01"` |
| `f.timestamp()` | A moment, see below |
| `f.file({ accept: ["image/png"], max_bytes: 5_000_000 })` | |
| `f.enum(Status)` | |
| `f.ref(Project)` | `.onDelete("cascade")` |
| `f.choice(category)` | |

| For all | Where |
|---|---|
| `.nullable()`, `.default(value)`, `.describe("...")` | everywhere |
| `.array()` | everywhere. On an entity it gives a [stored list](#stored-lists) |
| `.unique()` | entity fields |
| `.optional()` | params, inputs, outputs and payloads |

On an entity, `f.ref()` and `f.choice()` need a name that ends in `_id`, and give a relation: `owner_id` gives `owner`.

In params, inputs, outputs and payloads, `f.ref(Project)` says which entity the id belongs to, and the name can be anything. Write it instead of `f.uuid()`: an interface then knows what to offer, and the build stops when the input that finds the target is the id of something else. The service does not look the row up because of it. An id of no such row is refused when it is stored.

Fields can be reused with their limits, for example in a command: `title: Task.fields.title`. What only matters for storage, such as `.unique()`, does not follow along. `.nullable()` and `.default()` do.

### Limits on text

`.length(20)` with one number means **at least** 20 characters, not at most and not exactly. For at most 20, write `.maxLength(20)`. For both, write `.length(1, 20)`. The length is the number of Unicode code points.

`.pattern()` takes an I-Regexp ([RFC 9485](https://www.rfc-editor.org/rfc/rfc9485)), the part of regular expressions that all common engines agree on. It is not a JavaScript pattern. It always matches the whole value, so `^` and `$` are neither needed nor allowed. Write `[0-9]` for `\d` and `[A-Za-z0-9_]` for `\w`:

```ts
f.string().pattern("[A-Z]{2}-[0-9]{3}"); // "AB-123", and nothing before or after it
```

### Dates and timestamps

A date is a day without time and time zone, written `"2026-05-01"`. The day of the request is [`"request.today"`](#today). A timestamp comes back as UTC with milliseconds: `"2026-05-01T08:00:00.000Z"`. A caller sends a timestamp as an RFC 3339 time with a time zone, such as `"2026-05-01T10:00:00+02:00"`.

### Defaults

`.default()` takes a fixed value. On a date it also takes the day of the request, and on a timestamp the time of it:

| Written | On | Value |
|---|---|---|
| `.default("request.today")` | `f.date()` | The day of the request |
| `.default(e.today(14))` | `f.date()` | The day 14 days later. `e.today(-14)` is 14 days before |
| `.default("request.now")` | `f.timestamp()` | The time of the request |

These work on entity fields, params and inputs. They are refused on an output and a payload, where nothing is filled in, so write `f.date()` there and not the field of the entity. On other types, such as `f.string()`, the same text is a value. `request.today` needs a [`time_zone`](#today).

```ts
entity("Loan", {
  fields: { lent_on: f.date().default("request.today"), due_on: f.date().default(e.today(30)) },
  visibility: { row: allow.authenticated(), open: ["lent_on", "due_on"] },
});
```

### Stored lists

`.array()` on an entity field stores a list of short values, such as tags. A view finds the rows that have a value with `e.in`, and the list goes on the right:

```ts
const Company = entity("Company", {
  fields: { name: f.string().length(1, 120), tags: f.string().length(1, 40).array() },
  visibility: { row: allow.authenticated(), open: ["name", "tags"] },
});

view("company.list", {
  from: Company,
  params: { tag: f.string().optional() },
  where: e.given("param.tag", e.in("param.tag", "row.tags")),
  fields: ["id", "name", "tags"],
});
```

- The list is never `null`, and starts empty. `write.create` need not name it.
- Limits such as `.length(1, 40)` hold for each value. The order is kept, and the same value may come twice. At most 1000 values.
- A change replaces the whole list.
- It cannot be `.nullable()` or `.unique()`, have a `.default()`, or be sorted by, and `f.ref()`, `f.choice()`, `f.json()` and `f.file()` cannot be lists. For a list of those, use an entity of its own, with one row for each value.

### Several values as rows of their own

Use a stored list when the values are short texts or numbers that belong to this row alone. Use an entity between the two when a value is a row or an option, when something must be said about each pair, such as who added it, or when one value must be added without sending the whole list.

```ts
const tag = choiceSet("tag", { managed_by_roles: ["admin"] });
const CompanyTag = entity("CompanyTag", {
  fields: { company_id: f.ref("Company").onDelete("cascade"), tag_id: f.choice(tag) },
  // The same tag only once on a company.
  indexes: [{ fields: ["company_id", "tag_id"], unique: true }],
  visibility: { row: allow.authenticated(), open: ["company_id", "tag_id"] },
});
const Company = entity("Company", {
  fields: { name: f.string().length(1, 120) },
  relations: { tags: hasMany(CompanyTag, "company_id") },
  visibility: { row: allow.authenticated(), open: ["name"] },
});

view("company.list", {
  from: Company,
  params: { tag_id: f.choice(tag).optional() },
  where: e.given(
    "param.tag_id",
    e.exists("row.tags", "t", (t) => e.eq(t.tag_id, "param.tag_id")),
  ),
  fields: ["id", "name"],
  include: { tags: { fields: ["tag_id"], include: { tag: { fields: ["label", "color"] } } } },
});
```

Open `company_id` and `tag_id`: a row whose reference the caller may not read is not in the list, and not found by the filter. `CompanyTag` has a `visibility` of its own, which [does not follow the company](#a-child-does-not-follow-its-parent).

### Decimals

`f.decimal(2)` is an exact number with two decimals. Its values are texts, and never numbers: `"12.50"`. There are three places to write one, and they do not have the same rule:

| Where | Rule | Example |
|---|---|---|
| `.default()` | All the decimals must be written | `.default("0.00")`. `.default("0")` stops the build with `INVALID_DEFAULT` |
| `.min()`, `.max()` | A text. Fewer decimals are fine | `.min("0")` |
| What a caller sends | Fewer decimals are fine, more are refused. Nothing is rounded | `"7"` is stored as `"7.00"` |

A value that is stored or returned always has all its decimals. A leading zero, `+` and an exponent are refused: `"007.00"`, `"+5"` and `"1e3"`. So is the number `7`. Decimals compare as numbers: `"9.00"` is less than `"10.00"`.

```ts
entity("Order", {
  fields: { total: f.decimal(2).min("0").default("0.00") },
  visibility: { row: allow.authenticated(), open: ["total"] },
});
```

### What happens when a row is deleted

`.onDelete()` on an `f.ref()` says what happens to this row when the row it refers to is deleted:

| Value | What happens |
|---|---|
| `"restrict"` | The delete is stopped, and the caller gets `422 ReferenceViolation`. This is what you get without `.onDelete()` |
| `"cascade"` | This row is deleted too |
| `"set_null"` | The field becomes `null`. The field must be `.nullable()` |

`cascade` and `set_null` happen also when the `writes` of the command do not name this entity.

## Enums and choice sets

```ts
const Priority = enumType("Priority", ["low", "high"], { description: "How much it matters." });
const label = choiceSet("label", { managed_by_roles: ["admin"] });

entity("Ticket", {
  fields: { priority: f.enum(Priority), label_id: f.choice(label) },
  visibility: { row: allow.authenticated(), open: ["priority", "label_id"] },
});
```

An enum has fixed values, and code can depend on them. A choice set is a list of options that those with a role in `managed_by_roles` change while the service runs. It may also have a `description`, and `clients` as described under [clients](#clients).

**Rows that are sorted by an enum come in the order its values are written.** Declare them in the order you want them: low, normal, high, urgent. `e.lt` and `e.gt` do not work on an enum, since a new value in the middle would change an access rule. Write `e.in` with the values.

| You need | Use |
|---|---|
| Values that code depends on, and that only change with a new version | An enum |
| A list of names that somebody changes while the service runs | A choice set |
| The same, where each one has a property of its own | An entity |

**An option has no properties of its own.** When a kind of leave must say if it uses the yearly allowance, or a handler or a condition must read something about the chosen one, make it an entity with a view and commands. Others then refer to it with `f.ref(LeaveKind)`, and a form offers its rows from the view:

```ts
const LeaveKind = entity("LeaveKind", {
  fields: {
    name: f.string().length(1, 60).unique(),
    uses_allowance: f.bool(),
    active: f.bool().default(true),
  },
  visibility: { row: allow.authenticated(), open: ["name", "uses_allowance", "active"] },
});

view("leaveKind.list", { from: LeaveKind, fields: ["id", "name", "active"], sort_by: ["name"] });
command("leaveKind.create", {
  access: allow.role("hr"),
  input: { name: LeaveKind.fields.name, uses_allowance: LeaveKind.fields.uses_allowance },
  writes: [write.create(LeaveKind, "name", "uses_allowance")],
});
```

List them in `defineService`, under `types` and `choice_sets`. `f.enum()` takes the enum, not a list of values: make it with `enumType` first.

### The options of a choice set

An option has `id`, `key`, `label`, `color`, `sort_order` and `active`. It has no `name`. The `key` is `snake_case`, is unique in the set, and cannot be changed. A field `label_id` gives the relation `label`, so a view can return the option with the row:

```ts
view("ticket.list", {
  from: "Ticket",
  fields: ["priority", "label_id"],
  include: { label: { fields: ["key", "label", "color"] } },
});
```

`options` gives the set something to start with:

```ts
choiceSet("area", {
  managed_by_roles: ["admin"],
  options: [
    { key: "road", label: "Road" },
    { key: "water", label: "Water", color: "#0a66c2" },
  ],
});
```

Each time the service starts, the options whose `key` is missing are added. One that is there is never changed, so this never undoes what an administrator did. A label is data in one language. For a fixed list that is shown in several languages, use an enum.

An option cannot be deleted. It is archived, by setting `active` to `false`. A row that already has an archived option keeps it, and views still show it. A command that gets an archived option in its input answers `422 OptionArchived`, and one that gets an id that is not an option of the set answers `422 InvalidOption`.

The service has three addresses for each choice set. Only the `clients` of the choice set may use them:

| Address | What it does |
|---|---|
| `/options/{set}` | Lists the options, sorted by `sort_order` and then `key`. With `include_archived: true` also those that are archived |
| `/options/{set}/create` | Adds an option, with `key`, `label`, and if wanted `color` and `sort_order` |
| `/options/{set}/update` | Changes `label`, `color`, `sort_order` or `active` of the option with that `id` |

Changing options, and seeing archived ones, takes a role in `managed_by_roles`. Others get `403 Forbidden`.

## Entities

```ts
const Project = entity("Project", {
  fields: { name: f.string().length(1, 80) },
  relations: { tasks: hasMany("Task", "project_id") },
  indexes: [{ fields: ["name"], unique: true }],
  invariants: { named: e.neq("row.name", "") },
  visibility: {
    row: allow.any(allow.owner(), allow.role("admin")),
    open: ["name"],
    fields: { created_by_id: allow.role("admin") },
  },
});
```

| Key | Meaning |
|---|---|
| `description` | Text for people |
| `track_creator` | `false` leaves out `created_by_id` |
| `fields` | The fields |
| `relations` | Lists of rows that refer to this one: `hasMany("Task", "project_id")` |
| `indexes` | Hints about speed. With `unique: true`, a rule |
| `invariants` | Named conditions that every stored row must fit |
| `visibility` | Who may read rows and fields. It must be there |

`id`, `created_at`, `updated_at`, `version` and `created_by_id` are always there. A field that is in neither `open` nor `fields` is hidden from everyone. This also holds for the fields that are always there, except `id`. See [system fields are hidden](#system-fields-are-hidden-until-you-open-them).

An invariant may compare two fields of the row: `e.lte("row.starts_on", "row.ends_on")`. A write that would store a row that makes one false is refused with `422 InvariantViolation`. Only a false outcome breaks an invariant. An unknown outcome does not, so an invariant on a field that can be `null` lets a row with `null` through. This is the opposite of `forbid`, where unknown forbids. To refuse `null`, say so: `e.and(e.notNull("row.ends_on"), e.lte("row.starts_on", "row.ends_on"))`. An invariant cannot use `actor`, `request` or `e.exists`.

A service without a `User` gets one with `name`, open to everyone who is signed in, and `email`, which only the user can see. Write your own `entity("User", ...)` to change that.

## Access rules

| Rule | Lets through |
|---|---|
| `allow.public()` | everyone |
| `allow.authenticated()` | everyone who is signed in |
| `allow.role("hr", "admin")` | those with one of the roles |
| `allow.actorKind("user")` | that kind of client |
| `allow.owner("user_id")` | the user whose id is in the field. Default `created_by_id`. The field must refer to `User` |
| `allow.self()` | the user whose row it is. Only has a meaning on `User` |
| `allow.where(condition)` | when the condition is true |
| `allow.any(...)`, `allow.all(...)` | when one of the rules, or all of them, hold |

`forbid` has the same rules, except `public` and `authenticated`, and always wins:

```ts
access: { permit: allow.role("hr"), forbid: forbid.owner("user_id") } // not your own salary
```

In visibility, the rules look at the row. In a command, they look at its target.

`allow.self()` compares the `id` of the row with the caller's id. On any other entity than `User` it is never true. `allow.owner("depot_id")` is the same mistake when `depot_id` refers to a depot: an id of a depot is never the caller's id. Both let nobody through, so nothing leaks, but the rule does not do what it says. `vard build` warns about both, and about the same with `forbid`, which then stops nobody.

**A field whose rule refuses the caller is left out of the row.** The key is missing, and it is not `null`. `null` means that the caller may read the field, and that it has no value. With `fields: { email: allow.role("manager") }`, a view that lists `email` gives this:

```json
{ "id": "...", "name": "Kim", "email": "kim@example.com" }
{ "id": "...", "name": "Kim" }
```

The first is for a manager, and the second for everyone else. The rule is asked for each row, so the same answer may have some rows with the key and some without. In TypeScript such a field is `email?: string`. A related row the caller may not see is another matter: an [include](#views) of one row is then `null`.

One rule goes where a rule is asked for, not a list. There are two ways to say "one of these":

```ts
entity("Report", {
  fields: { text: f.string(), cost: f.int() },
  visibility: {
    row: allow.any(allow.owner(), allow.role("admin")),
    open: ["text"],
    // The same as allow.any(...), with room for a forbid.
    fields: { cost: { permit: [allow.owner(), allow.role("admin")], forbid: forbid.role("guest") } },
  },
});
```

`row`, each field under `fields`, and the `access` of a command all take either one rule or `{ permit, forbid }`. `permit` and `forbid` take one rule or a list.

A `forbid` that meets a value that is `null` forbids. `vard build` warns about it. `created_by_id` is `null` when the row was made by someone who was not signed in, so `forbid.owner()` without a field name writes the check for you: the field is not `null`, and holds the caller's id. With a field name it only compares, and you write the check yourself if the field can be `null`:

```ts
access: {
  permit: allow.authenticated(),
  forbid: forbid.where(e.and(e.notNull("target.assignee_id"), e.eq("target.assignee_id", "actor.id"))),
}
```

## Conditions

```ts
e.eq("row.status", "open");
e.and(e.gte("row.due_on", "2026-01-01"), e.notNull("row.owner_id"));
e.exists("row.project", "p", (p) => e.eq(p.owner_id, "actor.id"));
```

The operators are `eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `in`, `contains`, `startsWith`, `isNull`, `notNull`, `and`, `or`, `not` and `exists`.

A text such as `"row.status"` or `"actor.id"` is a variable, and any other text is a value. If a value looks like a variable, write `e.lit("row.status")`. `e.var("row.status")` says that it is a variable, for a name that is built in code.

A variable is one of `actor`, `request`, `input`, `target`, `row` and `param`, one dot, and a name. `actor` has `id`, `role` and `kind`, and `request` has `now` and [`today`](#today). A variable never goes through a relation. To read a field of a related row, use `e.exists`:

```ts
// Not e.eq("row.project.status", "open"): a variable has one dot.
e.exists("row.project", "p", (p) => e.eq(p.status, "open"));
```

A text that is written as a path, and is not a variable, stops the build, since it would be compared as the words themselves and a rule with it would stop nobody:

| Written | Why it is refused |
|---|---|
| `"row.project.status"`, `"target.company.name"` | One of the six words first, and more than one dot |
| `"params.search"`, `"rows.number"`, `"Row.number"` | Nearly one of the six words: an `s` too many, or a capital letter |
| `"user.name"`, `"User.name"` | The caller is `actor` |
| `"p.status"` as text inside `e.exists(..., "p", ...)` | The related row is the argument of the function: `p.status` without quotes |

The message says what to write. If you mean the text itself, write `e.lit("user.name")`.

A list holds fixed values, and never variables. So `e.in("actor.id", ["row.owner_id"])` is refused: write `e.eq("actor.id", "row.owner_id")`, and `e.or(...)` for several. Only a text that starts exactly with one of the six words, or with the name of an `e.exists` around it, and a dot, is refused in a list. `e.in("row.kind", ["user.created", "rows.csv"])` is a list of two texts. To have such a text in a list, wrap the whole list: `e.lit(["row.created"])`.

Other texts with a dot are values as before: `"a.b"`, `"1.2.3"`, `"www.example.com"`. A field name without `row.` in front, such as `"status"`, is also a value. `vard build` warns when such a word comes first in a comparison with a variable, as in `e.contains("receiver", "param.q")`, and is the name of a field that could be read there. On the right it is where a value goes, as in `e.eq("row.kind", "status")`, and nothing warns.

`e.contains` and `e.startsWith` do not tell capital letters from small ones: `"DUN"` matches `"Dune"`. `%` and `_` stand for themselves. `e.eq` and the other comparisons do tell them apart.

### Today

`"request.today"` is the day of the request, and can be compared with a date. `e.today(14)` is the day 14 days later in the calendar, and `e.today(-7)` the day a week before:

```ts
view("task.dueSoon", {
  from: Task,
  where: [e.gte("row.due_on", "request.today"), e.lte("row.due_on", e.today(14))],
  fields: ["id", "due_on"],
});
```

Which day it is depends on where you are, so the service must have a `time_zone`, a name such as `"Europe/Oslo"` or `"UTC"`. Without it, the build stops when `request.today` is used. It is the same for every caller, and nobody can choose the day by sending it. `vard build` warns when Node.js does not know the name.

`request.today` can be used in a view, in `visibility`, in `access`, in the `when` of an [error](#errors-of-a-command) and as a [default](#defaults). It cannot be used in an invariant, since a row does not change because a day has passed. `request.now` is a timestamp, and cannot be compared with a date.

Days from a field or an input cannot be added: `e.today()` takes a number. Work such a date out in the handler, and store it.

### More conditions

`e.always()` is a condition that is always true. `e.given` is shown under [views](#views).

## Views

```ts
view("task.list", {
  from: Task,
  params: { status: f.enum(Status).optional() },
  where: [e.given("param.status", e.eq("row.status", "param.status"))],
  fields: ["id", "title"],
  include: { assignee: { fields: ["name"] } },
  sort_by: ["due_on"],
});
```

| Key | Meaning |
|---|---|
| `description` | Text for people |
| `from` | The entity |
| `clients` | Who may use it, see [clients](#clients) |
| `params` | Values the caller can send |
| `where` | One condition, or a list where all must hold |
| `fields` | The fields to return |
| `totals` | Counts and sums, see [counting and summing](#counting-and-summing) |
| `include` | Related rows to return, by relation name |
| `sort_by` | The fields and totals the caller may sort by |
| `count` | `true` lets callers ask for the number of rows |
| `default_limit`, `max_limit` | Rows per page. 25 and 100 when left out |

`e.given` makes a filter count only when the caller sends the param.

An include has `fields`, and may have `where` and an `include` of its own. For a relation made with `hasMany` it may also have a fixed order and a largest number of rows, 50 when left out:

```ts
view("project.list", {
  from: "Project",
  fields: ["name"],
  include: {
    tasks: {
      fields: ["title"],
      where: e.eq("row.status", "todo"),
      sort_by: [{ field: "due_on", dir: "desc" }],
      limit: 5,
    },
  },
});
```

In the `where` of an include, `row` is the related row.

`fields` needs at least one name, except with [`totals`](#counting-and-summing). An include that is only there for the one inside it, such as through an entity between two others, names the reference that leads on:

```ts
view("company.tags", {
  from: "Company",
  fields: ["name"],
  // Not fields: []. The caller must be able to read tag_id to get the tag anyway.
  include: { tags: { fields: ["tag_id"], include: { tag: { fields: ["label"] } } } },
});
```

The `visibility` of the related entity holds in an include too. A related row that the caller may not see comes as `null`, also when the reference is not nullable, and so does one that does not fit the `where` of the include. A list from `hasMany` leaves such rows out, and can be `[]`. A client must therefore always be ready for `null`. `vard build` does not warn about a client that can never get an include.

A view has no access rules, and `where` is not a lock. Put what people must not see in the entity's `visibility`.

### A filter on a field the caller may not read

**In a `where`, a field that the caller may not read is `null`.** A comparison with it is unknown, and the row is left out without an error. Otherwise a caller could find a hidden salary by trying filters. Here, nobody it was made for gets a row:

```ts
entity("Application", {
  fields: { user_id: f.ref("User"), text: f.string() },
  visibility: {
    row: allow.any(allow.role("recruiter"), allow.owner("user_id")),
    open: ["text"],
    // Wrong: the candidate may see the row, and not that it is their own.
    fields: { user_id: allow.role("recruiter") },
    // Right: fields: { user_id: allow.any(allow.role("recruiter"), allow.owner("user_id")) },
  },
});
view("application.mine", {
  from: "Application",
  where: e.eq("row.user_id", "actor.id"),
  fields: ["id", "text"],
});
```

The same holds in the `where` of an include, for the fields of a related row in an `e.exists`, and for the reference that leads to it.

`vard build` warns when the rules alone show it: a role may see the rows, may never read a field in the `where`, and can therefore never get a row. A view or an include with only [`totals`](#counting-and-summing), `fields: []`, still gives its one row, and every number in it is zero. The warning says which of the two it is, and names the view, the role and the field. There are two ways out:

- **The view is for them:** let them read the field.
- **The view is not for them:** say who it is for, `where: [e.eq("actor.role", "recruiter"), ...]`. It is then also gone from [their menu](#a-list-for-some-roles).

It does not warn when a rule depends on the row, or when the filter is inside `e.given`, since the view can then give rows.

### Counting and summing

`totals` counts the rows, or sums a field of them. The rows that have the same values in `fields` become one:

```ts
const Deal = entity("Deal", {
  fields: { stage: f.string(), amount: f.decimal(2) },
  visibility: { row: allow.authenticated(), open: ["stage", "amount"] },
});

view("deal.pipeline", {
  from: Deal,
  fields: ["stage"],
  totals: { deals: { op: "count" }, value: { op: "sum", field: "amount" } },
  sort_by: ["stage", "value"],
});
// { "stage": "offer", "deals": 4, "value": "120000.00" }
```

- With `fields: []`, everything becomes one row, also when there is nothing to count.
- Only the rows that the caller may see are counted. A sum is left out of the answer when the caller may not read one of the values behind it.
- Rows are grouped by fields in `open`, and not by `id` or a list. An `int` or a `decimal` can be summed. A total cannot have the name of a field of the entity.
- There is no average, smallest or largest, and no grouping by month. For months, store a field for the period and group by it.

An include of a relation made with `hasMany` can have `totals` too. That gives a number for each row:

```ts
entity("Route", {
  fields: { name: f.string() },
  relations: {
    hikes: hasMany("Hike", "route_id"),
    // The same rows once more, to count them in another way.
    long_hikes: hasMany("Hike", "route_id"),
  },
  visibility: { row: allow.authenticated(), open: ["name"] },
});

view("route.list", {
  from: "Route",
  fields: ["id", "name"],
  include: {
    hikes: { fields: [], totals: { count: { op: "count" } } },
    long_hikes: {
      fields: [],
      where: e.gt("row.km", 20),
      totals: { count: { op: "count" } },
    },
  },
});
// { "id": "...", "name": "North", "hikes": { "count": 12 }, "long_hikes": { "count": 3 } }
```

Two counts of the same rows, such as all tasks and the open ones, are two relations with the same foreign key, each with its own `where` in the include.

### A list for some roles

Who may see a row is said in `visibility`. Sometimes a role may see the rows, and has no use for the list of them. Say so in the `where` of the view:

```ts
view("task.report", {
  from: Task,
  where: e.in("actor.role", ["lead", "admin"]),
  fields: ["title", "status"],
});
```

The service tells each caller which views and commands it can ever use, and a screen leaves out the others. This view then leaves the menu for everyone else. It narrows, and it is not a lock: those who may see the rows can still read them through another view. What must be secret goes in `visibility`.

## Commands

```ts
command("task.setStatus", {
  access: allow.owner("assignee_id"),
  input: { task_id: f.ref(Task), status: f.enum(Status) },
  target: { entity: Task, by: "task_id", check_version: true },
  writes: [write.update(Task, "status")],
});
```

| Key | Meaning |
|---|---|
| `description` | Text for people |
| `access` | Who may run it. It must be there |
| `clients` | Who may use it, see [clients](#clients) |
| `idempotency` | `"none"`, `"optional"` or `"required"`. `"optional"` when left out |
| `input`, `output` | Fields |
| `errors` | The command's own error codes, each with a [status](#errors-of-a-command), and maybe a condition. See [errors](#errors-of-a-command) |
| `target` | The row the command is about |
| `reads` | Entities the handler may read, besides those it writes and the target |
| `writes` | Everything the handler may change |
| `emits` | Events the handler may emit |
| `uses_ports` | Ports the handler may call |

`writes` is a list of `write.create(Task, "title")`, `write.update(Task, "status")` and `write.delete(Task)`. `input`, `output`, `errors`, `reads`, `writes`, `emits` and `uses_ports` may be left out when they are empty.

| Key in `target` | Meaning |
|---|---|
| `entity` | The entity of the row |
| `by` | The input that finds the row |
| `field` | The field it is compared with. `id` when left out, or another unique field |
| `check_version` | `true` adds the required input `expected_version` |
| `allow_hidden` | `true` lets the caller act on a row they cannot read. `access` alone then decides |

`allow_hidden` has a price. Without it, a row that the caller cannot see gives `404 NotFound`, the same answer as a row that does not exist. With it, that check is skipped: a caller that `access` refuses gets `403 Forbidden` for a row that exists and `404 NotFound` for one that does not, and can so tell a hidden row from a missing one. Use it only when `access` should decide alone.

### Errors of a command

An error is a code of your own with a status. With `when`, the service stops the command with that code itself, before the handler:

```ts
command("task.reopen", {
  access: allow.owner("assignee_id"),
  input: { task_id: f.ref(Task) },
  target: { entity: Task, by: "task_id" },
  errors: {
    // The service checks this one. A screen can leave the button out.
    NotDone: { status: 409, when: e.neq("target.status", "done") },
    // Only the handler can find this out.
    TooManyOpen: 409,
  },
  writes: [write.update(Task, "status")],
});
```

Write a `when` for every rule about state that can be written as a condition. An `if` in the handler says the same, but nobody can see it: not the one who reviews the document, and not a screen that would leave out a button that is always refused. A `when` can read what `access` can: `input`, `target`, `actor`, `request` and related rows with `e.exists`.

Where does a rule go?

| The rule is about | Where |
|---|---|
| Who may see | `visibility` of the entity |
| Who may run it | `access` |
| When it cannot be run, because of the state, the input, the day or related rows | `when` of an error |
| What is true of every stored row | An invariant |
| Something that must be counted or worked out | The handler, with an error without `when` |

**The command stops also when the condition is unknown.** A comparison with `null` is unknown, so an input that may be left out needs a check. `vard build` warns about it:

```ts
command("trip.plan", {
  access: allow.authenticated(),
  input: { starts_on: f.date(), ends_on: f.date().optional() },
  errors: {
    Backwards: {
      status: 422,
      // Without notNull, every trip without an end would be refused.
      when: e.and(e.notNull("input.ends_on"), e.lt("input.ends_on", "input.starts_on")),
    },
    InThePast: { status: 422, when: e.lt("input.starts_on", "request.today") },
  },
});
```

When several errors stop the command, the code that comes first in the alphabet is given. The caller must first get through `access`, and is told nothing about the state before that.

An invariant that a user can break should have a `when` too. The answer for an invariant does not say which one it was, and an error has a code that the interface can put into words.

A caller can try many inputs. An `access` or a `when` that compares an input with a field the caller may not read lets them find that field. Do such a comparison in the handler.

#### When an outside service fails

The status of an error is from 400 to 499. It can also be one of these three, for a service outside this one that the handler calls:

| Status | The outside service |
|---|---|
| 502 | gave an answer that cannot be used |
| 503 | is down, or takes no more requests now |
| 504 | did not answer in time |

```ts
command("task.remind", {
  access: allow.owner("assignee_id"),
  input: { task_id: f.ref(Task) },
  target: { entity: Task, by: "task_id" },
  errors: { MailDown: 503 },
  uses_ports: ["Mail"],
});
```

- **A [port](#events-and-ports) that fails does not give the code by itself.** The handler must catch the failure and stop with `MailDown`. When it does not, the caller gets `500 InternalError`, and is told nothing.
- They are written as a plain number. With a `when` they are refused: the service decides a `when` before the handler has called anything.
- Nothing is stored, and the code is never remembered for an idempotency key. The same request with the same key runs the command again. What the outside service did is not undone, and after a 504 nobody knows whether it did it. Give it something that is the same the next time, such as an id from the input, if it can use that to do the work once.

## Events and ports

An event is something a command can announce. A port is an outside service that a handler can call.

```ts
const TaskDone = event("TaskDone", { payload: { task_id: f.uuid() } });
const Mail = port("Mail", {
  methods: { sendMail: { input: { to: f.email(), text: f.string() }, output: {} } },
});

command("task.finish", {
  access: allow.owner("assignee_id"),
  input: { task_id: f.ref(Task) },
  target: { entity: Task, by: "task_id" },
  writes: [write.update(Task, "status")],
  emits: [TaskDone],
  uses_ports: [Mail],
});
```

Both may have a `description`, and so may each method of a port. List them in `defineService`, under `events` and `ports`.

## The service

```ts
const service = defineService({
  service: { id: "tasks", name: "Tasks", version: "1.0.0", time_zone: "Europe/Oslo" },
  clients: { web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true } },
  roles: ["member", "admin"],
  types: [Status],
  choice_sets: [category],
  entities: [Task],
  views: [view("task.all", { from: Task, fields: ["title"] })],
  commands: [],
  extensions: { my_tool: { color: "blue" } },
});

const doc = compile(service);
const changes = diff(doc, compile({ ...service, roles: ["member", "admin", "guest"] }));
```

`time_zone` decides [which day it is](#today), and may be left out when nothing asks. `types`, `choice_sets`, `events`, `ports` and `extensions` may be left out. Everything that is used must be listed: an entity, enum, choice set, event or port that a field, view or command was given as an object, but that is not in its list, stops `vard build` with its name and who uses it. `extensions` has one key for each tool that keeps data of its own in the document. It never changes how the service behaves.

`compile` gives the document as `vard build` writes it, without checking it. Check it with `validate` from vard-format. `diff` compares two documents that are valid, and gives the same changes as `vard diff --json`.

## Clients

| Key of a client | Values |
|---|---|
| `label` | Text for people |
| `auth` | How it signs in: `"session"`, `"bearer"`, `"api_key"` or `"none"` |
| `actor_kind` | What kind of caller it is: `"user"`, `"service"`, `"agent"` or `"anonymous"` |
| `default_exposed` | `true` gives it everything that does not list its clients. Only for `"user"` |

`"none"` and `"anonymous"` always go together: a client without sign-in is `{ auth: "none", actor_kind: "anonymous" }`. Its callers have `actor.id` and `actor.role` as `null`. The format does not say how signing in is done. That is up to the server that runs the service, so read its documentation for what `auth` sets up there.

A view, command or choice set without `clients` can be used by the clients with `default_exposed: true`. Only clients for people can have it. AI agents, services and anonymous callers must be listed every time, so none of them gets access because somebody forgot.

## Things that are easy to get wrong

### A child does not follow its parent

A task is not hidden because its project is. Every entity has its own `visibility`, and nothing is passed on. This rule looks as if it passes it on, but it lets everyone in, also callers who are not signed in:

```ts
entity("Task", {
  fields: { project_id: f.ref("Project"), title: f.string() },
  // Wrong: true for every task that has a project.
  visibility: { row: allow.where(e.exists("row.project", "p", (p) => e.notNull(p.id))) },
});
```

In a policy, `exists` sees all rows as they are stored, not only those the caller may see. Write the rule of the parent again, seen from the child. A function that takes the path makes it one rule in one place:

```ts
const inProject = (path: string) =>
  allow.where(
    e.exists(path, "p", (p) =>
      e.or(e.eq(p.created_by_id, "actor.id"), e.and(e.notNull("actor.id"), e.eq(p.private, false))),
    ),
  );

entity("Task", {
  fields: { project_id: f.ref("Project"), title: f.string() },
  visibility: { row: allow.any(allow.role("admin"), inProject("row.project")), open: ["title"] },
});
entity("Comment", {
  fields: { task_id: f.ref("Task"), text: f.string() },
  visibility: { row: allow.any(allow.role("admin"), inProject("row.task.project")), open: ["text"] },
});
```

The project itself has the same rule without `exists`, on its own fields. Only the `where` of a view sees what the caller may see, and there the rows are already limited by `visibility`.

### A command can have the parent as its target

A command that makes a new row has no row of its own to look at. Point `target` at the parent, and `access` can use the parent's fields:

```ts
command("task.create", {
  access: { permit: allow.authenticated(), forbid: forbid.where(e.eq("target.archived", true)) },
  input: { project_id: f.ref("Project"), title: f.string() },
  target: { entity: "Project", by: "project_id" },
  writes: [write.create("Task", "project_id", "title")],
});
```

In `access`, `target` is then the project, not the task. A caller who cannot see the project gets `404 NotFound`, the same answer as for a project that does not exist. So nobody adds a task to a project they may not see, without a rule for it in `access`.

### System fields are hidden until you open them

`created_at`, `updated_at`, `version` and `created_by_id` are hidden like every other field. A view can only return them, or sort by them, when they are in `open` or `fields` of the entity. Only `id` is always readable.

Open `version` on every entity that has a command with `check_version: true`. The client must send it back as `expected_version`, and can only do that if a view returns it:

```ts
entity("Note", {
  fields: { text: f.string() },
  visibility: { row: allow.owner(), open: ["text", "version", "updated_at"] },
});
```

### An `exists` inside an `exists`

The path of `e.exists` starts with `row`, `target` or the alias of an `exists` around it. To go through two lists, start the inner one at the alias of the outer one, written as text:

```ts
// True for those who work in the same department as the row.
e.exists("row.department", "d", () =>
  e.exists("d.employees", "peer", (peer) => e.eq(peer.user_id, "actor.id")),
);
```

### A rule that reads the caller's own row

`actor` has `id`, `role` and `kind`, and no other field of the user. A rule such as "an approver may approve an order up to their own limit" finds the caller's row with `e.exists`, through something that the target and `User` both have, and picks it out with `actor.id`:

```ts
entity("Company", {
  fields: { name: f.string() },
  relations: { users: hasMany("User", "company_id") },
  visibility: { row: allow.authenticated(), open: ["name"] },
});
entity("User", {
  fields: { company_id: f.ref("Company"), approval_limit: f.decimal(2).default("0.00") },
  visibility: { row: allow.self() },
});
entity("Order", {
  fields: { company_id: f.ref("Company"), total: f.decimal(2), approved: f.bool().default(false) },
  visibility: { row: allow.authenticated(), open: ["total", "approved"] },
});

const withinOwnLimit = e.exists("target.company.users", "me", (me) =>
  e.and(e.eq(me.id, "actor.id"), e.gte(me.approval_limit, "target.total")),
);
command("order.approve", {
  access: allow.role("approver"),
  input: { order_id: f.ref("Order") },
  target: { entity: "Order", by: "order_id" },
  errors: { AboveLimit: { status: 409, when: e.not(withinOwnLimit) } },
  writes: [write.update("Order", "approved")],
});
```

As an error, the user is told why. As `access: { permit: allow.all(allow.role("approver"), allow.where(withinOwnLimit)) }` they only get `403 Forbidden`. In both, `vard diff` reports a change that may let more through as `review`, and the caller need not be allowed to read the limit.

Without the first line of the `e.and`, one colleague with a high limit would be enough for everyone. When the target refers to the user itself, as in `target.approver`, the path is that reference. When the two have nothing in common, the rule cannot be written in the spec: check it in the handler, with an error without `when`. Nobody who reads the document or `vard diff` then sees it.

### Two bookings may not overlap

An entity has no rule about other rows than a unique index, so each command that stores a booking says it. Make the room the target, since an `e.exists` starts there:

```ts
entity("Room", {
  fields: { name: f.string(), booked_at: f.timestamp().nullable() },
  relations: { bookings: hasMany("Booking", "room_id") },
  visibility: { row: allow.authenticated(), open: ["name"] },
});
entity("Booking", {
  fields: { room_id: f.ref("Room"), starts_at: f.timestamp(), ends_at: f.timestamp() },
  invariants: { ends_after_start: e.gt("row.ends_at", "row.starts_at") },
  visibility: { row: allow.owner(), open: ["room_id", "starts_at", "ends_at"] },
});
command("booking.create", {
  access: allow.authenticated(),
  input: { room_id: f.ref("Room"), starts_at: f.timestamp(), ends_at: f.timestamp() },
  target: { entity: "Room", by: "room_id" },
  errors: {
    RoomTaken: {
      status: 409,
      when: e.exists("target.bookings", "b", (b) =>
        e.and(e.lt(b.starts_at, "input.ends_at"), e.gt(b.ends_at, "input.starts_at")),
      ),
    },
  },
  // The handler also sets booked_at, so that two bookings at once cannot both hold.
  writes: [write.create("Booking", "room_id", "starts_at", "ends_at"), write.update("Room", "booked_at")],
});
```

[Rules about status and time](https://github.com/davidtoska/vard-format/blob/main/docs/patterns.md) in vard-format has the whole of it, with a command that moves a booking and what happens with two requests at once. It also shows which status may follow which.

### Lines are entered one at a time

An input is one value, or a list of values of one type. It cannot be a list of objects, so an order cannot be sent together with its lines. `f.json()` takes them, and nothing in them is checked.

Let the order start as a draft instead. One command makes it, one adds a line, and the last one sends it:

```ts
const OrderStatus = enumType("OrderStatus", ["draft", "sent"]);
entity("Order", {
  fields: {
    title: f.string().length(1, 120),
    status: f.enum(OrderStatus).default("draft"),
    lines_changed_at: f.timestamp().nullable(),
  },
  relations: { lines: hasMany("OrderLine", "order_id") },
  visibility: {
    // Only the one who made it sees a draft.
    row: allow.any(
      allow.owner(),
      allow.all(allow.role("approver"), allow.where(e.neq("row.status", "draft"))),
    ),
    open: ["title", "status"],
  },
});
entity("OrderLine", {
  fields: {
    order_id: f.ref("Order").onDelete("cascade"),
    text: f.string().length(1, 200),
    quantity: f.int().min(1),
  },
  visibility: {
    // The rule of the order, seen from the line.
    row: allow.where(
      e.exists("row.order", "o", (o) =>
        e.or(
          e.eq(o.created_by_id, "actor.id"),
          e.and(e.eq("actor.role", "approver"), e.neq(o.status, "draft")),
        ),
      ),
    ),
    open: ["order_id", "text", "quantity", "created_at"],
  },
});

const NotDraft = { status: 409, when: e.neq("target.status", "draft") };
const order = { entity: "Order", by: "order_id" };

command("order.create", {
  access: allow.authenticated(),
  input: { title: f.string().length(1, 120) },
  output: { order_id: f.ref("Order") },
  writes: [write.create("Order", "title")],
});
command("order.addLine", {
  access: allow.owner(),
  input: { order_id: f.ref("Order"), text: f.string().length(1, 200), quantity: f.int().min(1) },
  target: order,
  errors: { NotDraft },
  // The handler also sets lines_changed_at, so that the order cannot be sent at the same time.
  writes: [
    write.create("OrderLine", "order_id", "text", "quantity"),
    write.update("Order", "lines_changed_at"),
  ],
});
command("order.removeLine", {
  access: allow.owner(),
  input: { order_id: f.ref("Order"), line_id: f.ref("OrderLine") },
  target: order,
  errors: {
    NotDraft,
    // Without it, a line of another order could be removed.
    NoSuchLine: {
      status: 422,
      when: e.not(e.exists("target.lines", "l", (l) => e.eq(l.id, "input.line_id"))),
    },
  },
  writes: [write.delete("OrderLine"), write.update("Order", "lines_changed_at")],
});
command("order.send", {
  access: allow.owner(),
  input: { order_id: f.ref("Order") },
  target: order,
  errors: {
    NotDraft,
    NoLines: {
      status: 409,
      when: e.not(e.exists("target.lines", "l", (l) => e.notNull(l.id))),
    },
  },
  writes: [write.update("Order", "status")],
});
view("order.get", {
  from: "Order",
  params: { order_id: f.ref("Order") },
  where: e.eq("row.id", "param.order_id"),
  fields: ["id", "title", "status"],
  include: {
    lines: {
      fields: ["id", "text", "quantity"],
      sort_by: [{ field: "created_at", dir: "asc" }],
      // 50 when left out, and the rest is then missing without a word.
      limit: 200,
    },
  },
});
```

- **Every command about a line has the order as its target, and changes it.** The target is protected against changes until a command is done, so no line is added or removed while the order is being sent. With the line as the target, or without the change, a line could be removed after `order.send` has looked for it. A command that changes a line is written as `order.removeLine`.
- **What a whole order must have is a `when` of the last command.** That every line has a price is one more: `e.exists("target.lines", "l", (l) => e.isNull(l.price))`.
- **Each command is stored by itself.** A user who stops halfway leaves a draft. Show people their drafts, and give them a command that deletes one. The lines go with it, because of `cascade`.

### `.optional()` and `.nullable()` give a copy

Every method of a field gives a new field. The field of the entity is as it was, so an input can be looser than what is stored:

```ts
const Person = entity("Person", {
  fields: { phone: f.string().maxLength(20) },
  visibility: { row: allow.authenticated(), open: ["phone"] },
});
// May be left out of the input. Person.fields.phone is still required.
const phone = Person.fields.phone.optional();
```

### A default follows the field into an input

An entity field with `.default()` keeps the default when it is reused as an input. An input with a default is filled in when the caller leaves it out. In a command that updates, the stored value would then be set back to the default. `vard build` warns about it. Declare such an input again, without the default:

```ts
const Job = entity("Job", {
  fields: { title: f.string(), active: f.bool().default(true) },
  visibility: { row: allow.authenticated(), open: ["title", "active"] },
});
command("job.edit", {
  access: allow.role("admin"),
  // Not Job.fields.active: a caller who only sends the title would set active to true again.
  input: { job_id: f.ref(Job), title: Job.fields.title.optional(), active: f.bool().optional() },
  target: { entity: Job, by: "job_id" },
  writes: [write.update(Job, "title", "active")],
});
```

For a command that creates, the default is what you want: `active: Job.fields.active`.

A default that is the day or the time of the request is also right in a command that finishes something: `input: { job_id: f.ref(Job), done_on: f.date().default("request.today") }`. `vard build` says nothing about it, unless the field of the entity has such a default too. The input may then have got it from the field by mistake, as in a command that edits.

### `forbid.role` also stops a caller who is not signed in

A caller who is not signed in has no role, so `actor.role` is `null`. The comparison is then unknown, and an unknown `forbid` forbids. This rule is open to everyone except guests, and except those who are not signed in:

```ts
access: { permit: allow.public(), forbid: forbid.role("guest") }
```

To let them through, write `forbid.where(e.and(e.notNull("actor.role"), e.eq("actor.role", "guest")))`. The same holds for `forbid.self()` and `forbid.owner("user_id")`, which compare with `actor.id`. `forbid.actorKind` is different, since every caller has a kind.

`vard build` warns with `CLIENT_ALWAYS_DENIED` when a command lists a client for callers who are not signed in, and its `access` can never let such a caller through. It does not warn when no such client is listed.

### A list on the right of `e.in`

`e.in` takes a list of fixed values, or a param, an input or a [stored field](#stored-lists) that is a list. The list is on the right:

```ts
view("task.byTitle", {
  from: Task,
  params: { titles: f.string().array().optional() },
  where: e.given("param.titles", e.in("row.title", "param.titles")),
  fields: ["title"],
});
```

### Listing clients replaces the usual ones

A view or a command without `clients` is only offered to the clients with `default_exposed: true`. A client without it, such as an AI agent, never sees the command until it is listed. And `clients` is the whole list: a client for people that is left out of it loses the command.

```ts
view("task.forAll", { from: Task, clients: ["web", "assistant"], fields: ["title"] });
```

### A date is not compared with `request.now`

`request.now` is a timestamp, and a date cannot be compared with a timestamp: `vard build` answers `TYPE_MISMATCH`. Use [`request.today`](#today) for a date, and `request.now` for a timestamp such as `created_at`. Do not let the caller send the day, except as a filter: a caller who sends the day can choose it.

### A rule with `row.` must be written again for a command

`allow.owner("user_id")` and `allow.self()` can be used both in `visibility` and in the `access` of a command: they look at `row` in the first and at `target` in the second. A rule made with `allow.where` holds the text you wrote. `row.` is refused in a command, and `target.` in `visibility`. To have the rule in one place, make it a function of what it looks at: the name for a plain comparison, and the path for an `exists`:

```ts
const assignedTo = (subject: "row" | "target") =>
  allow.where(e.eq(`${subject}.assignee_id`, "actor.id"));
const inOwnProject = (path: string) =>
  allow.where(e.exists(path, "p", (p) => e.eq(p.created_by_id, "actor.id")));

entity("Job", {
  fields: { project_id: f.ref("Project"), assignee_id: f.ref("User").nullable() },
  visibility: { row: allow.any(assignedTo("row"), inOwnProject("row.project")) },
});
command("job.close", {
  access: allow.any(assignedTo("target"), inOwnProject("target.project")),
  input: { job_id: f.ref("Job") },
  target: { entity: "Job", by: "job_id" },
  writes: [write.delete("Job")],
});
```

### A view has no order of its own

A view cannot name the order of its rows. When the caller does not ask for one, the rows come sorted by `id`. The order the caller asks for is used first, and `id` after it.

`sort_by` means two different things:

| Where | What it is | Example |
|---|---|---|
| In a view | The fields the caller may sort by. The caller picks the fields and the direction | `sort_by: ["due_on", "title"]` |
| In an include | The fixed order of the related rows, with a direction | `sort_by: [{ field: "due_on", dir: "desc" }]` |

A client that wants the newest rows first must ask for it, and `created_at` must then be in the view's `sort_by` and be readable.

### Sorting by a field of a related row

`sort_by` takes the fields of the entity the view is from, and its totals. `"student.name"` is refused. To get the students of a class by name, make the view from the entity that has the name, and choose its rows through the one between them:

```ts
entity("User", {
  fields: { name: f.string() },
  relations: { enrollments: hasMany("Enrollment", "student_id") },
  visibility: { row: allow.authenticated(), open: ["name"] },
});
view("class.students", {
  // Not from: "Enrollment", which has no name to sort by.
  from: "User",
  params: { class_id: f.ref("Class") },
  where: e.exists("row.enrollments", "en", (en) => e.eq(en.class_id, "param.class_id")),
  fields: ["id", "name"],
  include: { enrollments: { fields: ["id"], where: e.eq("row.class_id", "param.class_id") } },
  sort_by: ["name"],
});
```

The include gives the `id` of the enrollment, for a command that removes the student from the class. It comes as a list, since the service does not know that there is only one. A command for a button in the row can instead take the student and the class as inputs, and find the enrollment in the handler.

### 403 or an empty list

A caller that the `visibility.row` of the entity can never let through gets `403 Forbidden` from the view. A role that no `permit` names is one example. A caller that the rule could let through, but that has no rows right now, gets an empty list.

A list is also empty when the `where` reads [a field the caller may not read](#a-filter-on-a-field-the-caller-may-not-read). The row rule is then right, and the rule of the field is what to look at.

So an empty list does not tell you that the rule is right. Test a view with a caller who should be turned away, too.

### Checking a spec

`vard check` takes a document, such as `vard.json`. It cannot read a spec. `vard build` checks the spec before it writes the document. To check without writing, for example in CI, use `vard build --check`. It also fails when `vard.json` is not up to date.

These are warnings that only `vard build` gives, and they do not change the exit code:

- something that is [defined and not listed](#lists-from-several-files),
- a `time_zone` that Node.js does not know,
- an input with a default, in a command that [updates the field of the same name](#a-default-follows-the-field-into-an-input) on its target,
- `allow.self()` on another entity than `User`, and `allow.owner(field)` on a field that does not refer to `User`,
- a `where` that [never gives a row to a role](#a-filter-on-a-field-the-caller-may-not-read), or only totals of zero, because of a field it may not read,
- a [field name without `row.`](#conditions) first in a comparison.

When the same message holds for several places, `vard build` prints it once, with the other places under it. One wrong letter in a rule that twenty commands share is one message with twenty places.

### Fields and includes that several views share

Write a list that is shared with `as const`. Without it, TypeScript only knows that it holds texts, and not that they are fields of the entity. An include can be shared in the same way:

```ts
const taskFields = ["id", "title", "status"] as const;
const person = { fields: ["name"] } as const;

view("task.open", {
  from: Task,
  where: e.neq("row.status", "done"),
  fields: taskFields,
  include: { assignee: person },
});
view("task.mine", {
  from: Task,
  where: e.eq("row.assignee_id", "actor.id"),
  fields: [...taskFields, "due_on"],
  include: { assignee: person },
});
```

Every list in the language can be written with `as const`: roles, clients, the values of an enum and the others.

### Lists from several files

A large service is often split into files that each export their entities, views and commands. Put the lists together with spread:

```ts
const visibility = { row: allow.authenticated() };
const hr = { entities: [entity("Employee", { fields: { name: f.string() }, visibility })] };
const sales = { entities: [entity("Order", { fields: { sum: f.decimal(2) }, visibility })] };

const entities = [...hr.entities, ...sales.entities];
```

A list that is left out is not an error: the document is written without it. `vard build` therefore warns about every entity, view, command, enum, choice set, event and port that was made while the spec was loaded and is not in its list: `"company.create" is made with command(...), and is not in commands of defineService. It is not in the document.`

`[hr, sales].flatMap((m) => m.entities)` gives the same list when it runs, but TypeScript answers with a very long error, since every entity has a type of its own that names its fields.

## Reviewing changes

`vard diff old.json new.json` compares two documents. It does not care where they come from. `-` reads one of them from what is piped in:

```sh
git show main:vard.json | vard diff - vard.json
```

Windows PowerShell 5.1 changes letters such as `ø` when it pipes text. Use PowerShell 7.4 or newer, or save the old document to a file with another tool.

The changes are sorted into four levels:

| Level | Meaning |
|---|---|
| `review` | Someone may see or do more. A person should approve it |
| `breaking` | Existing clients may stop working |
| `data` | Rows that are already stored need attention |
| `info` | Everything else |

**The exit code of `vard diff` is 0 also when it finds changes that need a review.** It is only 1 when `--fail-on` names a level that was found: `vard diff old.json vard.json --fail-on review`. A script or an AI that reads the exit code must give `--fail-on`, or read the output.

When it cannot prove that a rule became stricter, it asks for a review with the code `ACCESS_WIDENED`. That does not always mean that more get through: the message says when `vard diff` cannot tell, and lists the conditions that were added and removed. A renamed field looks like one that is removed and one that is new.

A rule that goes from `e.today(14)` to `e.today(365)` is another rule, and is reviewed. So is an error that loses its `when`, or gets one that may stop less, and another `time_zone`.

## Reporting what was in the way

An AI that writes with this language **must** open an issue when it meets one of these, and not work around it in silence:

- a mistake in the language, the `vard` command or the validator,
- a message that did not say what was wrong, or suggested something that does not exist,
- something an application needed and the language could not say,
- a place where this guide was wrong, or not enough.

The issue goes to [vard-spec](https://github.com/davidtoska/vard-spec/issues) when it is about the language or the command, and to [vard-format](https://github.com/davidtoska/vard-format/issues) when it is about what a document can hold or what it means. Write it like this:

- **One issue for each round of work**, with a heading for each finding. Look through the open issues first, and add a comment to one that already says it.
- **Say the version**, and how large the work was: the number of entities, views and commands.
- **Copy the message** as it was printed, and the smallest spec that gives it.
- **Say what you needed to hear**, or what you wanted to write. Do not decide the solution.
- **Nothing from the application that is not needed**: no names of people, no addresses, no keys and no data.

An AI that cannot open an issue gives the same text to a person. Nothing is changed in the language because of one issue: they are gathered, and solved together.
