# Why it is like this

Short reasons for choices that are easy to question, so that they are not made again by accident. Reasons for the format itself belong in [vard-format](https://github.com/davidtoska/vard-format).

## The language

- **Only the entity decides who may read.** When views also had access rules, the same rule lived in two places, and the view that forgot it leaked. A new view can now only show what the entity already allows.
- **Fields are hidden until they are opened.** Forgetting something then gives a missing field, not a leaked salary.
- **`writes` is written out, never guessed from `input`.** The list is what a person reviews. A guess would change without anybody seeing it.
- **Only clients for people can be `default_exposed`.** An AI agent must never get access because somebody forgot to exclude it.
- **Unknown keys are errors.** A misspelled `visibilty` must not be a rule that quietly disappears. `compile` passes unknown keys on, so that the validator of the format rejects them.
- **`.optional()` and `.nullable()` are different things.** They were once one, and a value that was `null` on purpose was refused.
- **Texts such as `"row.status"` are variables.** Conditions are read far more often than they are written, and this keeps them short. `e.lit` is there for the rare text that looks like one. A text that is written as a path and is not a variable, such as `"row.project.status"` or `"params.q"`, is refused: as a value it made an access rule that stopped nobody, without a word.
- **A list refuses fewer texts than a comparison does.** In a comparison a variable is the usual thing to write, so a word that is nearly one is a mistake. In a list it is never possible, so `"user.created"` and `"rows.csv"` are values there. `"row.owner_id"` is refused, since as a value it made a rule that stopped nobody.
- **`f.ref()` on an input says what the id belongs to.** It was once thrown away, and a command could then find its target by the id of another entity: it asked for one thing and deleted another.
- **A rule about state is a `when`, not a part of `access`.** In `access`, a user is told that they may not do it when the case is only closed, and every change of a workflow looks like a change of access.
- **The warnings of `vard build` are about the language.** `allow.self()` on another entity gives a document that is valid and says what it says. Only the language knows that the author hardly meant it, so the validator of the format does not give these.
- **No `.minLength()`.** `.length(min)` keeps its meaning, and the guide explains it. Two ways to write one thing cannot be taken back.
- **References by name are allowed.** Two entities can refer to each other, and one of them must come first in the file.

## `vard diff`

- **When in doubt, ask a person.** A false alarm costs a minute. A change to access that looked safe can cost much more. Everything without a code of its own is reported as `review`.
- **Unknown counts differently in `permit` and `forbid`.** An unknown `permit` does not let anyone through, but an unknown `forbid` stops them. The comparison therefore has two modes, and is tested against thousands of random policies.
- **The days of `request.today` are a part of the variable.** If only the name was compared, a rule that opens 300 more days would look unchanged.
- **The `when` of an error is judged as a `forbid`.** It stops when it is true or unknown, so one that is removed, or not proven to stop as much, is `review`. An error with a `when` that gets a new name is therefore also `review`.
- **The exit code is 0 without `--fail-on`.** Most changes that are `review` are meant. A script says which levels should stop it.
- **It compares two documents, and knows nothing about git.** Only the user knows where the old one is.
- **A new command is always `review`**, since nobody has approved it before.
- **A renamed field is not recognised.** It looks like one that is removed and one that is new. A guess could hide that a closed field was opened under a new name.

## The package

- **No code generation here.** A generator only needs the document, and should work the same however the document was written.
- **One dependency:** vard-format, which has none.
- **The apps from the standard's own tests are written in the language**, and must give exactly the same documents. This tests the language against something it did not make itself.
