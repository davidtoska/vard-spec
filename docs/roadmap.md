# Roadmap

This repository is kept [stable](stability.md). It gets fixes, better messages and support for newer versions of vard-format. Before 1.0.0 it needs a format that is ready to be frozen, and a real application.

Everything else is tried in a repository for experiments first:

| Idea | Could end up in |
|---|---|
| A generator for vard/1 that passes the [HTTP tests](https://github.com/davidtoska/vard-format/tree/main/conformance) on a database | a repository of its own |
| Access matrix: which roles can read and change each field, and through which command. A person approves it once, and then only the differences | here |
| Common rules for which changes need a review, so that all tools agree | vard-format 1.1 |
| `vard init`, to start a project | here or with the generator |
| A studio to look at a spec in the browser | a repository of its own |

## Notes for the generator

Ideas about modules, adapters and queues are in [these notes](notes/2026-12-30-generator-and-modules.md).

- Handlers in folders by group: `src/handlers/task/create.ts` for `task.create`.
- Tool names for AI as `task_create`, since some do not accept a dot.
- Log why a row was reported as not found. The caller must not know, but the developer needs to.
- Leave a filter out of the SQL when its param is missing, so that indexes are used.
- Test on both SQLite and PostgreSQL. Parameters in the wrong order only show up with SQLite's `?`.
- Check access before the version, or the answer reveals that a hidden row exists.
- Compile the generated code with `strict`.
