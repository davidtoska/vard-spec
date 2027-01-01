# Changelog

vard-spec and [vard-format](https://github.com/davidtoska/vard-format) always have the same version.

## 0.3.0 (2027-01-01)

These changes come from what users reported after writing larger applications in the language. A spec gives the same document as in 0.2.0, and `api.txt` is the same.

### `vard build`

- An `entity`, `enumType`, `choiceSet`, `event` or `port` that is used as an object, but is not listed in `defineService`, is now named before the document is checked: `"Payment" is used by pay.make, and is not in entities of defineService.` Before, the validator said that nothing had that name, and could suggest another entity. All of them are reported in one run. A `User` of your own that is used but not listed is reported the same way. Before, the simple `User` was used in its place without a word. A reference by name is looked up by the validator, as before. `compile` throws the same error.
- A field that is `undefined`, for example `Appointment.fields.reason` after the field got a new name, is reported as `... is undefined. A field it was taken from may have been renamed or removed.` All of them are reported in one run. Before, the build stopped at the first with `must be a field`.
- An exception that is thrown while the spec file is loaded is printed with the file and the line, taken from the first place in the stack that is in a file of yours. The exit code is still 2.
- `vard build` and `vard check` add a line that starts with `In the spec:` to five messages from the validator, saying what to write in the language: `UNKNOWN_VARIABLE` for `row.` in a command (the row is `target`), `OPTIONAL_PARAM_IN_FILTER` (`e.given`), `NULLABLE_IN_FORBID` (`e.notNull` in `forbid.where`), `HIDDEN_FIELD` (`open`) and `EXISTS_ALWAYS_TRUE` (write the rule of the parent again). `--json` is as before.
- `vard --help` lists `--help` and `--version`.

### `vard diff`

Codes and levels are the same. The shape of `--json` is the same.

- A new field that is open, in a change that also removes a field of the same entity, is still `ACCESS_WIDENED` and `review`, since it may be the removed field with a new name. The message said `Before: is hidden. Now: is open.`, which was not true of a field that did not exist. It now says that the field is new, names the fields that were removed and how each could be read, and asks you to check that nothing more is shown. [Change codes](docs/diff.md#a-new-field-and-a-field-that-is-removed) explains it.
- **Another path.** A change to a field in `visibility.open` now has the path `/entities/<Entity>/visibility/open`, which is a place in the document, and the message names the field. Before, the path was `/entities/<Entity>/visibility/fields/<field>` also when nothing was there. A field with a rule of its own has the path it had. A tool that read the field name from the path of `ACCESS_WIDENED`, `ACCESS_NARROWED` or `FIELD_OPENED` must be changed.
- A removed field that could be read is reported as removed, not as `Now: is hidden.`
- `TYPE_CHANGED` writes a type as a type: `Was string, is now string[].` and `decimal(2)`. Before: `Was string, is now string true.`

### Documentation

- The README no longer says that there is no generator. A generator is a separate project, and this package does not need one. Every option of every command is in the README, and a test compares it with `vard --help`.
- The guide has more of what writers guessed wrong: an `exists` inside an `exists`, that `.optional()` and `.nullable()` give a copy, that a default follows a field into an input, that `forbid.role` also stops a caller who is not signed in, a list on the right of `e.in`, that `clients` replaces the usual clients, that there is no "today", and how to write a rule once for both `row` and `target`.
- The guide has a part for an AI, "Reporting what was in the way": open an issue, and do not work around a problem in silence.
- [Change codes](docs/diff.md) says which document a path points into, and what a path to a list means.

### Open questions

These need a person's approval, and nothing is changed for them.

- **`on_delete` from `cascade` or `set_null` to `restrict` is `info`.** Deletes that worked before are now refused, which may stop existing clients. `docs/diff.md` gives `ON_DELETE_CHANGED` the levels `review` and `info`, and the code reports `info` for every change to `restrict`. Should it be `breaking`?
- **A new open field together with a removed field is `review` also when the removed field was open.** Then a new name cannot show more than before. Should it be `FIELD_OPENED` in that case?
- **A condition on "the row in question"**, that becomes `row` in visibility and `target` in access, the way `allow.owner` already does. Today a rule with `allow.where` is written twice, or as a function of the name. It needs a new export.
- **A helper for "visible when its parent is"**, that puts the row rule of the parent inside an `exists`. Today the rule of the parent is written again by hand. It needs a new export, and the document it gives must still be one a person can review.
- **`forbid.owner(field)` for a field that can be `null`.** With a field name it only compares, and the validator warns. Writing the check for every nullable field would give another document for a spec that exists, as `forbid.owner()` did in 0.2.0.
- **Stricter types** for the names of roles, clients, events, relations and the fields of an include, for `target.by`, and for the fields of a related row in `e.exists`. They are texts today, and a wrong name is found by `vard build`, not by the editor. Every one of them changes `api.txt`.
- **An object that is not listed could be a type error** in `defineService`, in place of the message from `vard build`. It changes `api.txt`.
- **The roadmap** still lists a generator as an idea to try. It is a separate project now.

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
