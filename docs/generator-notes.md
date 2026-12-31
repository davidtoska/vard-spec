# Notes: the generator and modules

From a conversation on 2026-12-30. These are notes, not documentation. Nothing here is built yet. The headings say what is decided, wanted or only an idea.

## Decided

**Nothing about users is automatic.** No user, role or sign-in may appear in a document without somebody choosing it. Ready-made users come into the spec through packages that the app mounts on purpose, see [modules](#modules-the-direction).

The first step is to remove the automatic `User`. Today `compile` adds one with `name` and `email` when the service has none. That is an access rule nobody wrote, and at 1.0.0 it would be frozen. Without it, `MISSING_USER` from vard-format says that something is missing, instead of vard-spec filling it in.

The format still needs an entity named `User` in every document. An app that does not want a package can write its own.

To do, before 1.0.0:

- [ ] Remove `DEFAULT_USER` from `src/compile.ts`, and the comment in `src/builders.ts`.
- [ ] Write a `User` in `examples/tasks`, which uses the default today.
- [ ] Update `docs/guide.md`, and the test "a service without a User gets a simple one".
- [ ] Check the examples in the README and in getting started, and show a short `User` to copy.
- [ ] Add it to the changelog as a breaking change.

## The goal

A deterministic generator that turns a finished vard/1 document into as much of a safe service as possible. The same document and the same version of the generator always give the same code, byte for byte.

It lives in a repository of its own, see the [roadmap](roadmap.md).

## Decided: a safe core

The generated server is a deterministic core. No AI makes decisions inside it, and everything from outside is untrusted until it is checked.

- **Everything goes through a declared door.** Callers come in through views, commands, options and files. The service goes out through ports and events.
- **Ports are checked both ways.** What is sent must fit the `input` of the port, and what comes back must fit its `output`, before a handler sees it. A wrong answer stops the command.
- **AI is outside, like any other service.** It can be reached through a port. If it acts by itself, it is a client with `actor_kind: "agent"`, with the same checks as everyone else and only what lists it.
- **A valid answer is not a true answer.** The check finds the wrong form, not a wrong claim. What an AI suggests is therefore stored as a suggestion, and a person approves it where it matters.
- **Slow calls stay out of the transaction.** An event starts the work, the port is called afterwards, and the result comes back through a command of its own. A slow or missing AI then never holds up the core.
- **What leaves is visible.** The `input` of a port shows which data can be sent out, so it can be reviewed. Sensitive data needs a log of what was sent.

Deterministic means that the generated code, the access rules and the checks are always the same. What an outside service answers is not, and handwritten handlers are only as predictable as they are written.

**A gap in the format, to settle before 1.0.0:** chapter 3 of the standard does not say that port values must be checked, or what the answer is when they are wrong. The HTTP tests do not cover ports. A requirement added later would be new for every generator.

## Wanted: building in fixed steps

An application is built in a controlled order, where each step has a finished result that can be checked before the next one starts.

| Step | Result | Checked by |
|---|---|---|
| 1. Describe the server | A vard/1 document | The validator, and `vard diff` for changes in access |
| 2. Generate the server | A running service, with handlers written by hand | The conformance tests, and tests of the handlers |
| 3. Describe the user interface | A document in a new format, with a spec language of its own | A validator that also reads the vard/1 document |
| 4. Generate the user interface | Screens that work, but may look plain | Tests in a browser |
| 5. Decorate | The same screens with a theme, icons and a style | The same tests, which must still pass |

- **The dependency goes one way.** The interface format builds on the vard/1 document, and only uses its views, commands and options by name. vard/1 knows nothing about it, and can be frozen.
- **It depends on the document, not on the generated code.** Any server that follows vard/1 then works, whatever made it.
- **It holds what vard/1 leaves out:** labels, languages, order, layout, and the way from one screen to the next.
- **It has no access rules.** The server decides, so a mistake in a screen can never open something that is closed.
- **A change in the server is noticed.** If a view loses a field that a screen uses, the check of the interface fails before anything is generated.
- **Simple screens can come before step 3.** Plain lists and forms can be made from the vard/1 document alone, which gives something to use early.

The working name of its language is [vard-ui-spec](#wanted-a-spec-language-for-interfaces). It should wait until the first server runs, since using it will show what a screen needs.

## Modules: the direction

Ready-made parts, such as users, role assignment and an audit log, that can be used again from project to project.

- **A module is a TypeScript function in an npm package.** It returns entities, views, commands and ports, and the app adds them to `defineService`. This works today. It was tried with users, a command that assigns a role, and a mail port.
- **The app mounts its modules on purpose.** Installing a package changes nothing until the spec uses it.
- **The format stays one finished document.** The generator, and the person who approves access, see everything in one place.
- **Finished documents are not merged.** Both have a `User`, so they collide. In a simple merge the order decided which rules counted, and the result could be valid while showing `User` to everyone.
- **A collision is always an error.** Groups in names help: `user.assignRole`.
- **Upgrading a module is reviewed with `vard diff`**, like any other change.

A helper such as `use(users)` can come in 1.x, after two or three real modules have shown what is needed.

## Wanted: good error messages

A mistake should be found early, in the file where it was made, with a hint about how to fix it. That goes for every step, and for people as well as for an AI that writes a spec.

Mistakes are found in two places today: by TypeScript in the editor, and by `vard build`, which also runs the validator of vard-format. `vard check` checks a finished document. This is what `vard build` said when mistakes were made on purpose in `examples/tasks`:

| Mistake | Today | Should be better |
|---|---|---|
| The entity name `my task` | Explains the rule and suggests `MyTask` | Seven errors for one mistake. One is enough |
| The role `admn` | Suggests `admin` | |
| The field `titel` | "There is no field on Task named titel" | Does not suggest `title`, and adds two errors that follow from the first |
| The key `visibilty` | "Project.visibility.row needs a rule" | Does not mention the misspelled key |
| A syntax error | Only the text of the error | Does not say which file or line |

Goals for all the tools:

- **Point to the spec.** Today the place is a path in the document, such as `/entities/Task/visibility/open/3`. It should also name the file and line in TypeScript.
- **One mistake gives one error.** What follows from it is hidden, or gathered under it.
- **Say what is wrong, why, and what to write instead.**
- **The same form everywhere**, with a fixed code and `--json`, also when the spec cannot be compiled. An AI can then correct itself.

The wording is not locked at 1.0.0, so most of this can come later. Exit codes and the form of `--json` are locked, and must be right before.

## Wanted: many small packages

Small npm packages that each bring one feature. A package has two halves:

| Half | Belongs to | Works with |
|---|---|---|
| The description: entities, views, commands, ports | vard-spec | Every generator |
| The code: handlers and adapters | One target, such as Node.js | Every generator for that target that follows the same contract |

- **The target needs a stable contract** for handlers and adapters. Packages are written against it, and not against what the generator makes inside.
- **From outside, the language does not matter.** All servers speak the [HTTP protocol of vard/1](https://github.com/davidtoska/vard-format/blob/main/spec/4-http.md), so an interface or another application does not know if the server is written in JavaScript or Go.
- **A feature can also be a service of its own** behind a port. Then it is not tied to a language.
- **Few or no dependencies** in the packages.

## Idea: an application framework

A framework on top of vard-spec, with modules as a central part. It would be a repository of its own, so that vard-format and vard-spec can stay small and frozen.

| Part | Does |
|---|---|
| vard-format | The contract: what a document means |
| vard-spec | The language the app and its modules are written in |
| The framework | Brings together modules, handlers and adapters, and runs the generator |

A framework module could then hold more than its part of the spec: the handlers behind its commands, the adapters it can use, and perhaps screens. That may answer the first of the open questions below.

## Wanted: safe first, beautiful afterwards

This is the heart of it: first an application that is safe and works, even if it is not pretty yet. Then it can be decorated, without touching what makes it safe.

- **Decoration is a step of its own, after everything else.** It can be left out, done later, or done again. There can be more than one such step.
- **It cannot change what the application does.** Access, checks and data belong to the steps before. The server refuses the same things, whatever a screen looks like.
- **Themes** can be shared between applications, as in WordPress, but hold only CSS, icons, fonts and images. A theme never holds code that runs.
- **Icons are named by meaning.** The interface says `delete` or `save`, and the theme decides how it is drawn. A whole set can be replaced without touching a screen.
- **A theme brings everything it uses**, and fetches nothing from other sites. Otherwise a style could reveal who uses the application.
- **Decoration must not hide what matters.** Tests check that main actions, errors and warnings can still be seen and reached, also with a keyboard.

## Wanted: a spec language for interfaces

A language for describing user interfaces, made the same way as the one for servers. The working name is **vard-ui-spec**.

| | Server | Interface |
|---|---|---|
| The language people write | vard-spec | vard-ui-spec |
| The document it gives | vard/1, defined in vard-format | A format of its own, for example vard-ui/1 |
| What it builds on | Nothing | One vard/1 document |
| Targets | Node.js with SQLite first | Plain JavaScript in the browser first |

It could look like this. It is only a sketch, to have something to discuss:

```ts
export default defineInterface(service, {
  screens: [
    screen("tasks", {
      title: "Tasks",
      show: list("task.list", { columns: ["title", "status"], open: "task" }),
      actions: [form("task.create", { label: "New task" })],
    }),
  ],
});
```

- `"task.list"` and `"task.create"` come from the server document, so the editor can suggest them and find a wrong name.
- A form gets its fields, types and limits from the input of the command. Only labels and order are written here.
- More targets can come later, from the same document. Elm is one idea, since it is strict and predictable like the rest. A2UI is another.

**The spec decides much of how it looks, and CSS comes last.** A generated screen should be complete and easy to use, even if it looks plain.

| Decided in the spec | Decided in CSS at the end |
|---|---|
| Which component is used: table, cards, form, tabs | Colours and fonts |
| Layout: columns, groups, side panel, what comes first | Exact sizes and spacing |
| Emphasis: the main action, a warning, less important text | Borders, corners and shadows |
| What happens on a small screen | Movement |
| Loading, empty lists and errors | The look of the brand |

- **The choices are named and few**, such as `emphasis: "primary"` or `density: "compact"`. The spec never holds free CSS, colours or pixels, since it could then not be checked, or used for another target.
- **The generated HTML has fixed class names and CSS variables.** They are a contract, so that a style still works after everything is generated again.
- **The generator brings a plain style** that works and is accessible. The CSS of the app is a file of its own, which is never overwritten.

## Idea: the interface format, inspired by A2UI

[A2UI](https://a2ui.org/specification/v1.0-a2ui/) is an open protocol from Google, where an AI agent describes an interface as JSON and the client draws it. It is made for agents that send screens while they run, and does not know vard/1. Some of its ideas fit here:

- **A closed catalog of components.** The format can only use what is in it, and never contains code.
- **A flat list of components with ids**, which refer to each other, instead of deep nesting. That is easier to compare, and easier for an AI to write.
- **Structure and data are kept apart.** Components are bound to data, here to views.
- **Actions have names, and are not code.** Here they are commands.

This also gives AI a safe place in the building of an application. It writes the interface document and not free code, the validator rejects a view or command that does not exist, and the generator makes the same screens from it every time.

The interface format should be the contract, and stay independent of A2UI. A2UI could later be one of the things that are generated from it.

## Idea: ask for my capabilities

After signing in, an interface can ask which views and commands the caller may use, and hide the menus and buttons that would only give an error.

- **It is only a hint.** The server still checks every request.
- **It cannot know about single rows.** The rule *never allowed* in chapter 2 of the standard already says who can be turned away without looking at a row. The answer would be "never" or "perhaps", and the row decides the rest.
- **It only tells the caller about themselves**, and never names what their client is not listed for.
- **It is not in vard/1 today.** It can be a new address in 1.x, or something the target adds first. In vard/1 every interface could use it, whatever made the server.

## Idea: openings in a finished screen

A screen can have named openings, *slots*, where a component written by hand is put in, for example a Web Component in plain JavaScript.

- **The component gets only what the slot declares:** data the screen has already fetched, and the commands it may start.
- **If it needs more, that is written in the interface spec**, so that the validator and a person see it.
- **This is a rule for order, not a wall.** Code on the page can do what the signed-in user can do. The server still decides, but a component from others must be read before it is used.

## Idea: a fast loop while developing

A new screen often needs new data, and then the server spec must change too. That is on purpose, since new access to data must be declared. It should only feel quick:

- **A watch mode** checks, generates and restarts when a spec is saved. Handlers are not touched.
- **A new screen on existing views** needs nothing new from the server. **A new view** needs a new server, but no change in the database.
- **A change in stored data** needs a migration, and is never done silently.

## Idea: the first target

A *target* is what the generator makes from a document. The first could be Node.js with SQLite, with almost no dependencies.

- **SQLite first.** One file, no server, and quick to test. PostgreSQL should follow before 1.0.0, since databases answer differently, for example when two changes come at the same time.
- **The addresses are given by the format:** one for each view and one for each command, such as `/views/task.list` and `/commands/task.create`. In addition come fixed ones for options and files.
- **The target adds what the format leaves out**, such as sign-in and a health check.

## Wanted: few choices for AI

An AI that helps to build an application gets a limited number of choices in every step. It should not be able to write more than a person has time to read.

- **It writes specs, not free code**, and only what the format allows.
- **A person reads small changes.** `vard diff` shows what they mean, instead of thousands of lines of code.
- **People can write by hand too.** Data models and access need precision, and are good to write yourself. An AI can fill in views and screens. Both go through the same checks.
- **Handlers are the exception**, since they are code. They are small, can only do what the command declares, and must be read.

## Wanted: freeze a small part at a time

Write a draft, let an AI work on it, freeze a small part, and go on. Each part of a spec is either a draft or frozen.

| | Draft | Frozen |
|---|---|---|
| May be changed by | People and AI | Only a person, by opening it again |
| Checked by | The validator | The validator, and a comparison with what was frozen |
| In production | No, only while developing | Yes |

- **A person freezes**, for example with a command such as `vard freeze task.list`. An AI may suggest it, but not do it.
- **What is frozen is stored in a file of its own**, with an exact copy of the parts. The build fails when the spec no longer agrees with it. vard/1 needs no change for this.
- **What a part depends on is frozen with it.** A view means nothing without the entity it reads and the access rules there. The tool shows what comes along.
- **A draft must not open what is frozen.** A new command that writes to a frozen entity changes nothing in the entity, but gives someone more power over its data. That must be stopped until a person has approved it.
- **Additions may be allowed**, such as a new field that nobody can read yet. `vard diff` already sorts changes by what they mean, and can be used for this.
- **The rule must be enforced outside the AI.** If it can edit the file with what is frozen, nothing is frozen. Changes to that file need approval, for example in the pull request.

## Wanted: a generation gap

Generated code and handwritten code live in separate files, so that everything generated can be made again at any time without losing work.

| Generated, never edited by hand | Handwritten, never overwritten |
|---|---|
| Types for entities, views and commands | The body of each handler |
| Checks of input, access, versions and idempotency | Adapters for ports |
| The signature of each handler | Sign-in, unless a package brings it |

- **A handler is one function.** It gets input that is already checked, the caller, and a limited access to the data.
- **The access is limited to what the command declares.** The handler does not get the database itself, since it could then get around `writes`. The types show the limits in the editor, and the running service checks them too.
- **The types are the link between the two sides.** When the document changes, the handlers that no longer fit give type errors.
- **A missing handler stops the service from starting**, with a message that names the command.

Open: may the generator make an empty handler file the first time, and then leave it alone?

## Decided: event handlers belong in the spec

The first half of domain events is in vard/1 today. An event and its content are declared under `events`, a command lists it in `emits`, and it is stored in the same transaction as the change. Nothing says who listens. A person who reads the document sees that `CaseReported` is announced, but not that it leads to a mail.

The other half must be there too, as **event handlers**. They are something else than commands:

| | Command handler | Event handler |
|---|---|---|
| Started by | A caller, over HTTP | An event, after it is stored |
| Who is it for | The caller, with a role | Nobody is signed in |
| Answer | `output` to the caller | None |
| When it fails | The caller gets an error | It is tried again, and set aside after too many times |
| Runs | Once for each request | At least once, so it must handle the same event twice |

It is declared as strictly as a command. Otherwise it would be a back door around the access rules. A sketch:

```ts
eventHandler("case.notifyReported", {
  on: CaseReported,
  reads: [Case],
  writes: [write.update(Case, "notified_at")],
  uses_ports: [Mail],
});
```

- **It can only do what it lists**, and has no address over HTTP.
- **It must be reviewed.** For `vard diff`, a new event handler, or one that may do more, is always `review`.
- **It can emit events of its own.** The tools should find circles.
- **An event may have several handlers.** Each is tried again by itself, so one that fails does not stop the others.

### Long jobs

A port can start work that takes minutes or hours. The command only stores its change and an event, and answers at once. There are then two cases:

- **The answer comes while the handler waits.** The port is called outside the transaction, the answer is checked against its `output`, and the result is stored in a short transaction afterwards.
- **The answer comes much later.** The handler only starts the job and stores its id. The outside service reports the result through a command of its own, as a client with `actor_kind: "service"`. The answer is then checked like all other input.

### To decide

- The name in the document, for example `event_handlers`.
- Is it needed in 1.0.0? It is a new optional key, so it can also come in 1.1. The safest is to try the design in the first generator before it is frozen.
- **An event needs an id and a time.** The standard does not require it today, though an event may be delivered twice. This must be settled before 1.0.0.
- **The content of an event is a copy**, without the rules in `visibility`. It should hold ids, and not sensitive data.

## Idea: tell the screen when something changed later

`invalidates` in the answer of a command only covers what the command itself changed. An event handler changes something afterwards, and the screen must learn of it.

- **A stream from the server**, with Server-Sent Events. That is ordinary HTTP, and `EventSource` in the browser connects again by itself.
- **It only says which views are out of date**, never what is in them. The screen fetches the view again, so the access rules hold as always.
- **It only names views the client may use.** That something changed can also reveal something, so it must be considered what each caller is told.
- **A message to one person is a row.** "Your mail was not sent, since the address is wrong" is stored in an ordinary entity that only the receiver can see, and shown in an ordinary view. It is not lost if the person is offline.
- **Notifications can be one of the first packages**: an entity, a view, a command to mark as read, and a small part of a screen. The format needs nothing new.

## Missing: not discussed enough yet

- Work at fixed times, such as reminders and cleaning up.
- A plan for changing stored data when the spec changes.
- Rate limits, logs, monitoring and backup.

## Ideas for the generator

- **Ports with adapters.** The document declares the port, such as sending mail. The generator makes the interface, and the project chooses the adapter: SMTP, a mail service, or a fake one for tests.
- **An outbox.** What shall be sent is stored in the same transaction as the change, and sent afterwards. In vard/1 this fits events, which already work this way. A port is called directly from the handler.
- **At least once, not exactly once.** A service can crash after sending and before writing that it did. Each message therefore has a fixed id, which the adapter passes on so that the receiver can reject a copy.
- **Queues.** The simplest is a table in the database that the server reads from. Another adapter can use an external queue or pub/sub service. All adapters follow the same rules for retries and for messages that keep failing.
- **Ready-made screens.** Lists, forms and detail pages from the fields and views, in plain JavaScript.

## Open questions

- Is a part marked as frozen in the spec itself, or only in the file beside it? Only the file is safer, since there is one place to protect.
- How does a module deliver its handlers? The format does not describe them, so the generator must decide.
- Roles are fixed in the document. Assigning them is data, and the sign-in must read it. Where does that belong?
- How does an app add a relation or a field to an entity from a module? A field works today when the module takes it as an argument.
- Does a form know what a reference in an input points to? Today `f.ref()` in an input becomes a plain `uuid` in the document.
- Can a module bring its own screens to the interface format, as it brings entities to the spec?
