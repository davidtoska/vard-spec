# Guide

A spec is a TypeScript file that ends with `export default defineService({ ... })`. What each part means is defined in [the format](https://github.com/davidtoska/vard-format/blob/main/spec/1-format.md). This guide shows how to write it.

Things refer to each other as objects (`from: Employee`) or by name (`from: "Employee"`). Use the name when the other one is defined further down. With objects, your editor suggests field names and marks wrong ones.

## Fields

| Field | Methods of its own |
|---|---|
| `f.string()`, `f.email()` | `.length(min, max)`, `.maxLength(max)`, `.pattern("[a-z]+")` |
| `f.int()`, `f.float()` | `.min(1)`, `.max(5)` |
| `f.decimal(2)` | `.min("0")`, `.max("1000.50")`. Limits are texts |
| `f.bool()`, `f.uuid()`, `f.date()`, `f.timestamp()`, `f.json()` | |
| `f.file({ accept: ["image/png"], max_bytes: 5_000_000 })` | |
| `f.enum(Status)` | |
| `f.ref(Project)` | `.onDelete("cascade")` |
| `f.choice(category)` | |

| For all | Where |
|---|---|
| `.nullable()`, `.default(value)`, `.describe("...")` | everywhere |
| `.unique()` | entity fields |
| `.optional()`, `.array()` | params, inputs, outputs and payloads |

On an entity, `f.ref()` and `f.choice()` need a name that ends in `_id`, and give a relation: `owner_id` gives `owner`.

Fields can be reused with their limits, for example in a command: `title: Task.fields.title`. What only matters for storage, such as `.unique()`, does not follow along. `.nullable()` and `.default()` do.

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

`id`, `created_at`, `updated_at`, `version` and `created_by_id` are always there. A field that is in neither `open` nor `fields` is hidden from everyone.

A service without a `User` gets one with `name`, open to everyone who is signed in, and `email`, which only the user can see. Write your own `entity("User", ...)` to change that.

## Access rules

| Rule | Lets through |
|---|---|
| `allow.public()` | everyone |
| `allow.authenticated()` | everyone who is signed in |
| `allow.role("hr", "admin")` | those with one of the roles |
| `allow.actorKind("user")` | that kind of client |
| `allow.owner("user_id")` | the user whose id is in the field. Default `created_by_id` |
| `allow.self()` | the user whose row it is |
| `allow.where(condition)` | when the condition is true |
| `allow.any(...)`, `allow.all(...)` | when one of the rules, or all of them, hold |

`forbid` has the same rules, except `public` and `authenticated`, and always wins:

```ts
access: { permit: allow.role("hr"), forbid: forbid.owner("user_id") } // not your own salary
```

In visibility, the rules look at the row. In a command, they look at its target.

A `forbid` that meets a value that is `null` forbids. `vard build` warns about it.

## Conditions

```ts
e.eq("row.status", "open");
e.and(e.gte("row.due_on", "2026-01-01"), e.notNull("row.owner_id"));
e.exists("row.project", "p", (p) => e.eq(p.owner_id, "actor.id"));
```

The operators are `eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `in`, `contains`, `startsWith`, `isNull`, `notNull`, `and`, `or`, `not` and `exists`.

A text such as `"row.status"` or `"actor.id"` is a variable, and any other text is a value. If a value looks like a variable, write `e.lit("row.status")`.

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

Every condition in `where` must hold. `e.given` makes a filter count only when the caller sends the param.

A view has no access rules, and `where` is not a lock. Put what people must not see in the entity's `visibility`.

## Commands

```ts
command("task.setStatus", {
  access: allow.owner("assignee_id"),
  input: { task_id: f.ref(Task), status: f.enum(Status) },
  target: { entity: Task, by: "task_id", check_version: true },
  writes: [write.update(Task, "status")],
});
```

`writes` lists everything the handler may change: `write.create(Task, "title")`, `write.update(Task, "status")` and `write.delete(Task)`. `input`, `output`, `errors`, `reads`, `writes` and `emits` may be left out when they are empty, and `idempotency` is `"optional"` unless you say otherwise.

## Clients

A view, command or choice set without `clients` can be used by the clients with `default_exposed: true`. Only clients for people can have it. AI agents, services and anonymous callers must be listed every time, so none of them gets access because somebody forgot.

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

When it cannot prove that a rule became stricter, it asks for a review. A renamed field looks like one that is removed and one that is new.
