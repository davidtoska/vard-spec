# vard-spec

Write a backend as a short TypeScript file: its data, who may read it, and what can change it. The `vard` command turns the file into a [vard/1](https://github.com/davidtoska/vard-format) document, checks it, and tells you what a change means for access, clients and stored data.

The format itself lives in [vard-format](https://github.com/davidtoska/vard-format). This package is only a pleasant way to write it, so it can get new shortcuts without the format changing.

> **Status: 0.1.0, not published on npm.** The language is meant to stay as it is, but is not frozen before the format is. See [stability](docs/stability.md). There is no generator for vard/1 yet, so a document cannot be run as a server.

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

Employees see their own salary, but this command can only change the phone number. A larger example is in [`examples/tasks`](examples/tasks/service.vard.ts), and the whole language is in the [guide](docs/guide.md). [Why it is like this](docs/decisions.md) has the reasons.

## Commands

| Command | What it does |
|---|---|
| `vard build service.vard.ts` | Writes `vard.json`. With `--check` it only fails if the file is not up to date |
| `vard check vard.json` | Checks a document against the standard |
| `vard diff old.json new.json` | Shows what the difference between two documents means. See [all the codes](docs/diff.md) |

Inside a project that has the package, run them with `npx vard` or `pnpm vard`. Without installing, the package must be named, because it is called something else than the command: `npx -p vard-spec vard build`. That will work once the package is on npm.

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

New ideas are tried elsewhere first, see the [roadmap](docs/roadmap.md).

## License

[MIT](LICENSE)
