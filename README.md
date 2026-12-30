# vard-spec

Write a backend as a short TypeScript file: its data, who may read it, and what can change it. The `vard` command turns the file into a [vard/1](https://github.com/davidtoska/vard-format) document, checks it, and tells you what a change means for access, clients and stored data.

The format itself lives in [vard-format](https://github.com/davidtoska/vard-format). This package is only a pleasant way to write it, so it can get new shortcuts without the format changing.

> **The goal is to freeze this repository.** At 1.0.0 the language, the `vard` command and everything in [`api.txt`](api.txt) are locked. After that there are only corrections, and additions that break nothing. A spec written then will give the same document for all of 1.x. See [stability](docs/stability.md).
>
> **Status: 0.1.1, a draft.** It always has the same version as vard-format, and both are frozen together. There is no generator for vard/1 yet, so a document cannot be run as a server.

## Where to start

| You want to | Read |
|---|---|
| try it | [Getting started](docs/getting-started.md) |
| learn the language | [Guide](docs/guide.md) |
| understand what `vard diff` says | [Change codes](docs/diff.md) |
| know what you can rely on | [Stability](docs/stability.md) |
| know why it is like this | [Decisions](docs/decisions.md) |

## Example

```ts
import { allow, command, defineService, entity, f, view, write } from "vard-spec";

const Employee = entity("Employee", {
  fields: {
    user_id: f.ref("User").unique(),
    phone: f.string().nullable(),
    salary: f.decimal(2).min("0"),
  },
  visibility: {
    row: allow.any(allow.owner("user_id"), allow.role("hr")),
    open: ["phone", "salary"],
  },
});

export default defineService({
  service: { id: "staff", name: "Staff", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
  },
  roles: ["employee", "hr"],
  entities: [Employee],
  views: [view("employee.list", { from: Employee, fields: ["phone", "salary"] })],
  commands: [
    command("employee.updatePhone", {
      access: allow.owner("user_id"),
      input: { employee_id: f.ref(Employee), phone: Employee.fields.phone },
      target: { entity: Employee, by: "employee_id" },
      writes: [write.update(Employee, "phone")],
    }),
  ],
});
```

Employees see their own salary, but this command can only change the phone number. A larger example is in [`examples/tasks`](examples/tasks/service.vard.ts).

## Commands

| Command | What it does |
|---|---|
| `vard build service.vard.ts` | Writes `vard.json`. With `--check` it only fails if the file is not up to date |
| `vard check vard.json` | Checks a document against the standard |
| `vard diff old.json new.json` | Shows what the difference between two documents means. See [all the codes](docs/diff.md) |

In a project that has the package, run them with `npx --no-install vard` or `pnpm vard`. Without `--no-install`, npx would fetch another package called `vard` if this one was missing.

Commit both the spec and `vard.json`. In CI, stop a change that gives someone more access until a person has approved it. `-` reads one of the documents from what is piped in, here the one on the main branch:

```sh
vard build --check
git show origin/main:vard.json | vard diff - vard.json --fail-on review
```

## Development

Needs Node 22.18 or newer, and pnpm.

```sh
pnpm install
pnpm check
```

`pnpm check` builds, checks types and style, runs the tests, and checks that the example and the list of everything public, `api.txt`, are up to date. The tests write the two apps from the conformance tests of vard-format in this language, and expect exactly the same documents.

New ideas are tried elsewhere first, see the [roadmap](docs/roadmap.md). New versions are made as described in [releasing](docs/releasing.md).

## License

[MIT](LICENSE)
