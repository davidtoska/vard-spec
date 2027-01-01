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

List them in `defineService`, under `types` and `choice_sets`.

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
| `include` | Related rows to return, by relation name |
| `sort_by` | The fields the caller may sort by |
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

| Key | Meaning |
|---|---|
| `description` | Text for people |
| `access` | Who may run it. It must be there |
| `clients` | Who may use it, see [clients](#clients) |
| `idempotency` | `"none"`, `"optional"` or `"required"`. `"optional"` when left out |
| `input`, `output` | Fields |
| `errors` | The command's own error codes, each with a status from 400 to 499: `{ TaskClosed: 409 }` |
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
  service: { id: "tasks", name: "Tasks", version: "1.0.0" },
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

`types`, `choice_sets`, `events`, `ports` and `extensions` may be left out. Everything that is used must be listed: an entity, enum, choice set, event or port that a field, view or command was given as an object, but that is not in its list, stops `vard build` with its name and who uses it. `extensions` has one key for each tool that keeps data of its own in the document. It never changes how the service behaves.

`compile` gives the document as `vard build` writes it, without checking it. Check it with `validate` from vard-format. `diff` compares two documents that are valid, and gives the same changes as `vard diff --json`.

## Clients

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

An entity field with `.default()` keeps the default when it is reused as an input. An input with a default is filled in when the caller leaves it out. In a command that updates, the stored value would then be set back to the default. Declare such an input again, without the default:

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

### `forbid.role` also stops a caller who is not signed in

A caller who is not signed in has no role, so `actor.role` is `null`. The comparison is then unknown, and an unknown `forbid` forbids. This rule is open to everyone except guests, and except those who are not signed in:

```ts
access: { permit: allow.public(), forbid: forbid.role("guest") }
```

To let them through, write `forbid.where(e.and(e.notNull("actor.role"), e.eq("actor.role", "guest")))`. The same holds for `forbid.self()` and `forbid.owner("user_id")`, which compare with `actor.id`. `forbid.actorKind` is different, since every caller has a kind. `vard build` does not warn about any of this: it only warns about fields that can be `null`.

### A list on the right of `e.in`

`e.in` takes a list of fixed values, or a param or input that is a list. The list is on the right:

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

### There is no "today"

`request.now` is a timestamp, and a date cannot be compared with a timestamp: `vard build` answers `TYPE_MISMATCH`. Nothing in a condition gives the date of today. Let the caller send it:

```ts
view("task.due", {
  from: Task,
  params: { today: f.date() },
  where: e.lte("row.due_on", "param.today"),
  fields: ["title"],
});
```

A rule in `visibility` cannot read a param, so it cannot depend on the day. A field that is a timestamp, such as `created_at`, can be compared with `request.now` in a `where` and in a rule.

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

### 403 or an empty list

A caller that the `visibility.row` of the entity can never let through gets `403 Forbidden` from the view. A role that no `permit` names is one example. A caller that the rule could let through, but that has no rows right now, gets an empty list.

So an empty list does not tell you that the rule is right. Test a view with a caller who should be turned away, too.

### Checking a spec

`vard check` takes a document, such as `vard.json`. It cannot read a spec. `vard build` checks the spec before it writes the document. To check without writing, for example in CI, use `vard build --check`. It also fails when `vard.json` is not up to date.

### Lists from several files

A large service is often split into files that each export their entities, views and commands. Put the lists together with spread:

```ts
const visibility = { row: allow.authenticated() };
const hr = { entities: [entity("Employee", { fields: { name: f.string() }, visibility })] };
const sales = { entities: [entity("Order", { fields: { sum: f.decimal(2) }, visibility })] };

const entities = [...hr.entities, ...sales.entities];
```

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

When it cannot prove that a rule became stricter, it asks for a review with the code `ACCESS_WIDENED`. That does not always mean that more get through: the message says when `vard diff` cannot tell, and lists the conditions that were added and removed. A renamed field looks like one that is removed and one that is new.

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
