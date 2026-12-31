# Changelog

vard-spec and [vard-format](https://github.com/davidtoska/vard-format) always have the same version.

## 0.2.0 (2026-12-31)

Builds on vard-format 0.2.0. These changes come from writing two large services in the language.

### A spec means something else: `forbid.owner()`

`forbid.owner()` without a field name, and `forbid.owner("created_by_id")`, now give another document. Every other rule gives the same document as before.

| | The condition in `forbid` |
|---|---|
| Before | `row.created_by_id = actor.id` |
| Now | `row.created_by_id is not null and row.created_by_id = actor.id` |

In a command, `row` is `target`.

What differs is a row without a creator, where `created_by_id` is `null`. Before, the comparison was unknown, and an unknown `forbid` forbids: the rule turned away every caller for such a row. Now the rule is false for such a row, and does not turn anyone away. For a row with a creator nothing differs: the creator is forbidden, and so is a caller who is not signed in.

The old form always gave the warning `NULLABLE_IN_FORBID` from vard-format. The new form is what the warning asks for.

If you use `forbid.owner()`, build again and read the difference in `vard.json`. `vard diff` reports it as `ACCESS_WIDENED`. To keep the old meaning, write `forbid.where(e.eq("row.created_by_id", "actor.id"))`.

`forbid.owner("other_field")` is as before, and so is `allow.owner()`.

### Changed

- `vard diff` no longer says "More may get through" when it cannot tell. A rule that it can prove neither narrower nor wider now says that the rule is different and must be read. The code is still `ACCESS_WIDENED` and the level `review`.
- `vard diff` shows a changed rule as the conditions that were removed and added, one on each line, in text such as `target.user_id = actor.id`. Before, it printed the whole old and new rule as JSON. Changed filters and invariants are shown the same way. Messages now have several lines. Codes, levels, paths and the shape of `--json` are the same.
- The package now contains `docs`, `api.txt`, `CHANGELOG.md` and `examples/tasks/service.vard.ts`, so the links in the README and the documentation work where the package is installed.

### Documentation

- The guide has a part about things that are easy to get wrong: a child does not follow its parent's visibility, a command can have the parent as its target, system fields are hidden until they are opened, a view has no order of its own, 403 or an empty list, how to check a spec, and lists from several files.
- The guide now shows everything in `api.txt`: enums and choice sets, events and ports, `e.always`, `e.var`, `compile` and `diff`, `extensions`, and every key of an entity, a view, an include, a command and a target.

`api.txt` is the same as in 0.1.1.

## 0.1.1 (2026-12-30)

Builds on vard-format 0.1.1. The language and the `vard` command are the same as in 0.1.0.

## 0.1.0 (2026-12-30)

The first draft: the spec language, `compile`, `diff`, and the `vard` command with `build`, `check` and `diff`. It writes vard/1 as in vard-format 0.1.0.

The documentation has a page for getting started, a guide, the change codes, the reasons for how it is made, and what can be relied on. The goal is to freeze everything public at 1.0.0.
