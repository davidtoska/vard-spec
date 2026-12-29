# Roadmap

## Order

1. **A generator for vard/1** that passes the [HTTP tests](https://github.com/davidtoska/vard-format/tree/main/conformance) on a database. The [one for `srv/1`](https://github.com/davidtoska/backend-dsl/tree/feat/srv-studio) is the starting point. [Another branch](https://github.com/davidtoska/backend-dsl/tree/claude/admiring-knuth-jclu02) has SQL for the new rules about who can read.
2. **A real application** built on it.
3. **vard-format 1.0.0**, which freezes the format. Then this package can be published and depend on a version instead of a commit.

The generator and the studio get repositories of their own.

## Ideas for this package

- **Access matrix:** a table of which roles can read and change each field, and through which command. A person approves it once, and then only the differences.
- **Rules for `vard diff` in the standard**, so that every tool asks for a review of the same changes. Could come in format 1.1.
- **`vard init`**, when there is a generator to start a project with.

## Ideas for the generator

- Handlers in folders by group: `src/handlers/task/create.ts` for `task.create`.
- Tool names for AI as `task_create`, since some do not accept a dot.
- Log why a row was reported as not found. The caller must not know, but the developer needs to.
- Leave a filter out of the SQL when its param is missing, so that indexes are used.

[Older notes](https://github.com/davidtoska/backend-dsl/blob/14bd269/docs/IDEER-OG-VEIKART.md), in Norwegian, explain why the format became as it is.
