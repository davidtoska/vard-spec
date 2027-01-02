# Changelog

vard-spec and [vard-format](https://github.com/davidtoska/vard-format) always have the same version.

## 0.4.0 (2027-01-02)

The language, `vard diff` and the documentation for everything that is new in vard-format: a condition on an error, totals, today, stored lists, options that a choice set starts with, and what an id belongs to. It also has what ten apps that were built by AI agents met on the way, from the open issues. The [changelog of vard-format](https://github.com/davidtoska/vard-format/blob/main/CHANGELOG.md) says what each part means.

`api.txt` has the additions below, and lists that are `readonly`. Nothing is taken away.

### What is different for a spec that built before

- **The same spec gives a document with more in it, once.** `f.ref(Task)` on a param, input, output, payload or port value now gives `references` in the document. Before, it was thrown away. Nothing else is different, and the service behaves as before. `vard diff` says `TEXT_CHANGED`, and `info`, for each.
- **Some of these specs stop building,** and it was always a mistake: an input that finds the target and is made with `f.ref` of another entity (`INVALID_TARGET`), `f.ref` of an entity that does not exist (`UNKNOWN_ENTITY`), and `f.ref(...).default(...)` on a param or an input (`INVALID_DEFAULT`).
- **Rows sorted by an enum come in the order its values are written,** and no longer in alphabetical order. The document is the same, and means something else. Read the order of the values in every `enumType` that a view sorts by.
- **A text that is written as a path in a condition is refused.** See [below](#a-spec-that-built-before-is-now-refused-a-text-written-as-a-path).

### New in the language

| Written | What it is |
|---|---|
| `errors: { NotDraft: { status: 409, when: e.neq("target.status", "draft") } }` | The service stops the command with that code itself, when the condition is true or unknown |
| `totals: { deals: { op: "count" }, value: { op: "sum", field: "amount" } }` | On a view, and on an include of a relation made with `hasMany`. The rows with the same values in `fields` become one |
| `time_zone: "Europe/Oslo"` in `service` | Which day it is |
| `"request.today"`, `e.today(14)` | The day of the request, and the day 14 days later, in a condition |
| `f.date().default("request.today")`, `f.date().default(e.today(14))`, `f.timestamp().default("request.now")` | A default that is the day or the time of the request. On other types the text is a value, as before |
| `f.string().array()` on an entity | A stored list. Before, it stopped the build |
| `options: [{ key: "road", label: "Road" }]` in `choiceSet` | What the set starts with |
| `errors: { MailDown: 503 }` | 502, 503 and 504, for an outside service that fails. Only as a plain number, and not with a `when` |

In `totals` of a view, the editor refuses a sum of a field that is not a number. It does not know that a `float` or a list cannot be summed, and in an include it knows no field names: `vard build` refuses those, with `INVALID_TOTAL` or `UNKNOWN_FIELD`. In `sort_by` of a view, the editor knows the names of the totals. New type: `Total`.

### Lists written with `as const`

Every list that the language reads is now `readonly` in the types, so a list of fields or an include that several views share can be written with `as const`, and need not be spread: `fields: bookFields`. This holds for views, includes, entities, enums, choice sets, commands, rules, conditions and `defineService`. What is written with the functions of the language compiles as before. Code that **changes** a list through one of these types, such as `service.views.push(...)` on a `ServiceInput`, or hands one to a function that asks for a list it can change, is now an error in TypeScript. Make a new list: `{ ...service, views: [...service.views, more] }`. Nothing is different when it runs.

### `vard diff` for what is new

No new codes. [Change codes](docs/diff.md) explains each of these.

- The number of days is a part of the variable. An access rule that goes from 14 to 365 days is `review`, and one that is proven to open fewer days is `info`.
- An error that loses its `when`, or is removed with it, and a `when` that is not proven to stop as much as before, is `review`: `ERROR_CHANGED` and `ERROR_REMOVED`. A new or stricter one is `info`.
- Another `time_zone` is `CHANGED`, and `review`.
- A view that starts or stops giving totals is `TYPE_CHANGED`, and one more field to group by is `OUTPUT_ADDED`, both `breaking`.
- Other start options of a choice set are `DEFAULT_CHANGED`, and `info`.
- `ORDER_CHANGED` for an enum says that lists sorted by it change order. It is now also given when a value is added or removed in the same change.
- A description that is added or removed is `TEXT_CHANGED`, and `info`, as one that is changed. Before, it was `CHANGED`, and `review`, on everything but the service and a field. In a port, this also holds for the description of a method and of its values, where a changed one was `review` too.
- A port where only the `references` of a value are different is `TEXT_CHANGED`, and `info`.
- `array: false` on a field or a value is the same as no `array`, and is no change. Before, it was `TYPE_CHANGED` with the same type on both sides. On a value of a port, `array`, `nullable` and `optional` that are `false` are no change either. Before, they were `CHANGED`, and `review`.

### New warnings in `vard build`

They do not change the exit code.

- A `time_zone` that Node.js does not know.
- A command that has an input with a default, and updates the field of the same name on its target: a caller who leaves it out sets the stored value back. Nothing is said when the default is `request.today` or `request.now`, as in a command that finishes something, unless the field itself has such a default. The warning then says that the stored value becomes the day or the time of the request.
- `allow.self()` and `forbid.self()` on another entity than `User`, and `allow.owner(field)` and `forbid.owner(field)` on a field that does not refer to `User`.

- A `where` of a view or an include that no row can ever fit for a role that may see the rows, because it reads a field that the role may never read. Such a field is `null` there, and the list was empty without a word. With only `totals` and `fields: []`, there is still one row, and the warning says that its totals are always zero. Nothing is said when a rule depends on the row.
- The name of a field without `row.` in front, first in a comparison with a variable: `e.contains("receiver", "param.q")` compared with that word.

An include without `fields`, and a view that sorts by `"student.name"`, get a line that says what to write. `NULLABLE_IN_FORBID` for the `when` of an error gets a line that starts with `In the spec:`.

### A spec that built before is now refused: a text written as a path

A text in a condition that is written as a path, and is not a variable, now stops the build. Before, it became a fixed text without a word, and the rule compared with those words: a `forbid` with it stopped nobody, and a `where` with it gave no rows.

| Written | Message |
|---|---|
| `"row.depot.code"`, `"target.company.status"`: one of `actor`, `request`, `input`, `target`, `row` and `param`, and more than one dot | `... is not a variable: a variable has one dot`, and how to read a field of a related row with `e.exists` |
| `"params.search"`, `"rows.number"`, `"Row.number"`: nearly one of the six words | `Did you mean "param.search"?` |
| `"user.name"`, `"User.name"` | `The caller is "actor": actor.id, actor.role and actor.kind.` |
| `"d.code"` as text inside `e.exists(..., "d", ...)` | Use the argument of the function, or `e.var("d.code")` |

Every message ends with `If you mean the text itself, write e.lit("...")`, and `vard build` prints the file and the line. Other texts with a dot are values as before: `"a.b"`, `"1.2.3"`, `"www.example.com"`.

In a list, a text is refused when its first word is exactly one of the six words, or the name of an `e.exists` around it: `e.in("actor.id", ["row.owner_id"])` compared with those words, and let nobody through or stopped nobody. A word that is only nearly one is a value there, since a variable is never possible in a list: `e.in("row.kind", ["user.created", "rows.csv"])` builds. To have `"row.created"` itself in a list, wrap the whole list: `e.lit(["row.created"])`.

This also stops a text that was meant as a value: in a comparison, the name of an event such as `"user.created"`, or of a file such as `"rows.csv"` or `"input.data.json"`. If your spec has such a text on purpose, wrap it in `e.lit(...)`: the document is then the same as before. If it was a mistake, the rule never did what it says, and the fix gives another document. Read the difference with `vard diff`.

A field name without `row.` in front, such as `e.contains("receiver", "param.q")`, is still a value, since the language cannot tell it from a word. When it comes first in the comparison, `vard build` [warns](#new-warnings-in-vard-build).

### Messages from `vard build`

- A view, command, entity, enum, choice set, event or port that was made while the spec was loaded, and is not in its list in `defineService`, gives a warning: `warning: "company.create" is made with command(...), and is not in commands of defineService. It is not in the document.` Before, a list that was left out of `defineService` gave a document without it, and no word. The exit code is not changed by it.
- The same message from the validator at several places is printed once, with the other places under it: `The same message for 20 more places:`. `vard check` does the same. `--json` is as before.
- A `service` without the `service` key is told that the key is missing. Before, the message said that the file must have `export default defineService`.
- A list where one rule goes, as in `row: [a, b]`, says that a list goes inside `permit`, or in `allow.any(a, b)`. Before: `has the unknown key "0"`.
- An unknown key that holds a rule, a field or a definition is named with its place: `user.list has the unknown key "access". A view has no access rule: who may read is said in the visibility of the entity.` and `defineService has the unknown key "wiews". Did you mean "views"?`. Before, the message showed the source of a function. An unknown key with a plain value is named by the validator, as before.
- `f.enum(["a", "b"])` says to make the enum with `enumType("Kind", [...])` first.
- `entities: { User, Depot }` says that `entities` is a list. The same for the other lists of `defineService`, and for `reads`, `writes`, `emits` and `uses_ports` of a command, with the name of the command.
- A `target` without `entity` says so.
- `e.exists("row.shipment")` without its function says what the three values are. A value that is `undefined` in a condition says that a related row only has its own fields.
- `default_exposed` on a client whose `actor_kind` is missing or does not exist, such as `"human"`, stops the build as before, and the message now lists the kinds. Before, it said that the client is not used by people.
- A value that cannot be in a document is said in words, such as `an allow.* or forbid.* rule` or `the entity "Note"`.
- Two more messages from the validator get a line that starts with `In the spec:`: `CLIENT_ALWAYS_DENIED` on a command that has a `forbid` (how to let a caller who is not signed in past `forbid.role`), and `UNKNOWN_VARIABLE` for `target.` in visibility (the row is `row`).

### The help and one message of `vard diff`

- `vard --help` lists `info` among the levels of `--fail-on`, which was always accepted, and says that the exit code is 0 whatever is found unless `--fail-on` is given. `docs/diff.md` and the guide say it too.
- `ORDER_CHANGED` for the `sort_by` of a view no longer says `The usual order may be different.` A view has no order of its own, and the message says so.

### Names that every JavaScript object has

`constructor` is a valid name of a field, a role, a client and more, and an operation, a method of a port and a value of an enum can also be named `toString`, `valueOf` or `hasOwnProperty`. Every lookup by a name now sees only what the document has.

- **`vard diff` called more access less.** A hidden field named `constructor` that got a rule of its own was `ACCESS_NARROWED`, and `info`, when another field of the entity had a rule. It is now `ACCESS_WIDENED`, and `review`, as for every other name. If you have a field with this name, read its visibility again.
- An entity or a write with a name such as `__proto__` or `constructor`, which is not valid, reaches the validator, which names it. Before, the build stopped with a message about something else, or a write to `__proto__` was left out of the document without a word.

### Documentation

- New in the guide: where a rule goes, counting and summing, two counts of the same rows, a list for some roles, today, defaults that are the day or the time, stored lists, the order of an enum, the options a set starts with, `f.ref` on an input, and how to enter lines one at a time with a draft, since an order cannot be sent together with its lines. The section "There is no today" is gone.
- The guide says that `vard build` warns with `CLIENT_ALWAYS_DENIED`. It said that nothing warns about `forbid.role` and callers who are not signed in.
- New in the guide: `.length(20)` means at least 20, what `.pattern()` takes, the form of a date and a timestamp, the three rules for a decimal text, the three values of `.onDelete()`, the fields and the addresses of the options of a choice set, what breaks an invariant and what does not, that `allow.self()` only has a meaning on `User`, one rule or `{ permit, forbid }`, what a variable is, that `e.contains` and `e.startsWith` do not tell capital letters apart, that a related row the caller may not see is `null` in an include, what `allow_hidden` costs, and the values of `auth` and `actor_kind`.

### Tests

- `planner`, the third app of the standard's conformance tests, is written in the language, and gives exactly the same document. That includes an input and an output named `constructor`. `staff` and `casework` have the two commands that are new there.

### The open questions, answered

These are the questions that came with issues 4 to 7, and those under 0.3.0 that have an answer now. [Why it is like this](docs/decisions.md) has the reasons.

**Settled:**

- **A text written as a path stays refused** in a comparison. In a list, only what starts exactly as a variable is refused.
- **A warning for `allow.self()` on another entity than `User`, for `allow.owner` on a field that does not refer to `User`, and for an input with a default that a command updates:** `vard build` gives them, see above.
- **A warning for the name of a field first in a comparison,** as in `e.contains("receiver", "param.q")`: `vard build` gives it, see above.

**Declined, with what to do instead:**

- **`.minLength()`:** `.length(20)` keeps its meaning, "at least 20", and the guide explains it.
- **Another exit code for `vard diff`:** give `--fail-on review`.
- **A warning for a client that can never get an include:** a public page that shows more to those who are signed in is right. The guide says that nothing warns.
- **A condition on "the row in question"** (0.3.0): write a function of the name or the path, as the guide shows.
- **A helper for "visible when its parent is"** (0.3.0): write the rule of the parent as a function that takes the path.
- **Stricter types for names** of roles, clients, inputs and related fields (0.3.0): `vard build` names each wrong one, with what it should have been.

**Left for later, since it can be added without breaking anything:**

- The package on npm, so that pnpm does not ask for a line with the commit at every version.

**Still open, from 0.3.0,** and nothing is changed for them:

- The level in `vard diff` of `on_delete` that becomes `restrict`, and of a new open field together with a removed one that was open.
- `forbid.owner(field)` for a field that can be `null`.
- A type error for an object that is not listed in `defineService`.
- A generator as an idea in the roadmap.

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
