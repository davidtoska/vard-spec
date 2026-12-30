# Stability

**The goal is to freeze this repository at 1.0.0, with a public interface that never breaks.** People and tools should be able to rely on it for years. It is therefore small, and changes slowly. New ideas are tried in another repository first, and come here when they have been used in practice.

## What you can rely on

| What | Locked by |
|---|---|
| **The same spec gives the same document.** An upgrade never changes who has access | The conformance apps in `test/apps`, and `examples/tasks/vard.json` |
| Everything exported from `vard-spec` | `api.txt` |
| The `vard` commands, their options and exit codes | `test/cli.test.ts` |
| The JSON from `vard check --json` and `vard diff --json`, except the messages | `test/cli.test.ts` |
| The [codes and levels](diff.md) of `vard diff` | `test/diff.test.ts` and `test/docs.test.ts` |

You cannot rely on the wording of messages, on files inside `dist`, or on `def`, `__kind` and `__rule` on the objects the functions return.

## Versions

| Change | From 1.0.0 |
|---|---|
| Fixed bugs, better messages and documentation | patch |
| New functions, options, change codes, and support for a newer vard-format 1.x | minor |
| Something is removed or renamed, or a spec gives a document that means something else | major |

vard-spec and vard-format always have the same version, so a new number may come without changes here. The changelog then says so.

Two exceptions:

- A fix that closes a security hole may come in a patch, even if it changes something above. The changelog then says so under its own heading.
- `vard diff` may become stricter in a minor version, so that a change which was `info` becomes `review`. It never becomes less strict without a proof that the change is safe.

Before 1.0.0, a minor version may break things. Every such change is in the [changelog](../CHANGELOG.md).

## Before 1.0.0

1. vard-format is ready to be frozen. Both become 1.0.0 together.
2. A real application has been written in the language, without a need to change it.

## Changing something that is locked

`pnpm check` fails when the public interface changes. If the change is wanted, run `pnpm api`, write it in the changelog, and let a person approve the difference in `api.txt`.
