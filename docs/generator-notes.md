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
| 4. Generate the user interface | Screens that call the service | Tests in a browser |

- **The dependency goes one way.** The interface format builds on the vard/1 document, and only uses its views, commands and options by name. vard/1 knows nothing about it, and can be frozen.
- **It depends on the document, not on the generated code.** Any server that follows vard/1 then works, whatever made it.
- **It holds what vard/1 leaves out:** labels, languages, order, layout, and the way from one screen to the next.
- **It has no access rules.** The server decides, so a mistake in a screen can never open something that is closed.
- **A change in the server is noticed.** If a view loses a field that a screen uses, the check of the interface fails before anything is generated.
- **Simple screens can come before step 3.** Plain lists and forms can be made from the vard/1 document alone, which gives something to use early.

The new format needs a name. It should wait until the first server runs, since using it will show what a screen needs.

## Modules: the direction

Ready-made parts, such as users, role assignment and an audit log, that can be used again from project to project.

- **A module is a TypeScript function in an npm package.** It returns entities, views, commands and ports, and the app adds them to `defineService`. This works today. It was tried with users, a command that assigns a role, and a mail port.
- **The app mounts its modules on purpose.** Installing a package changes nothing until the spec uses it.
- **The format stays one finished document.** The generator, and the person who approves access, see everything in one place.
- **Finished documents are not merged.** Both have a `User`, so they collide. In a simple merge the order decided which rules counted, and the result could be valid while showing `User` to everyone.
- **A collision is always an error.** Groups in names help: `user.assignRole`.
- **Upgrading a module is reviewed with `vard diff`**, like any other change.

A helper such as `use(users)` can come in 1.x, after two or three real modules have shown what is needed.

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

## Idea: the first target

A *target* is what the generator makes from a document. The first could be Node.js with SQLite, with almost no dependencies.

- **SQLite first.** One file, no server, and quick to test. PostgreSQL should follow before 1.0.0, since databases answer differently, for example when two changes come at the same time.
- **The addresses are given by the format:** one for each view and one for each command, such as `/views/task.list` and `/commands/task.create`. In addition come fixed ones for options and files.
- **The target adds what the format leaves out**, such as sign-in and a health check.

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

## Ideas for the generator

- **Ports with adapters.** The document declares the port, such as sending mail. The generator makes the interface, and the project chooses the adapter: SMTP, a mail service, or a fake one for tests.
- **An outbox.** What shall be sent is stored in the same transaction as the change, and sent afterwards. In vard/1 this fits events, which already work this way. A port is called directly from the handler.
- **At least once, not exactly once.** A service can crash after sending and before writing that it did. Each message therefore has a fixed id, which the adapter passes on so that the receiver can reject a copy.
- **Queues.** The simplest is a table in the database that the server reads from. Another adapter can use an external queue or pub/sub service. All adapters follow the same rules for retries and for messages that keep failing.
- **Ready-made screens.** Lists, forms and detail pages from the fields and views, in plain JavaScript.

## Open questions

- How does a module deliver its handlers? The format does not describe them, so the generator must decide.
- Roles are fixed in the document. Assigning them is data, and the sign-in must read it. Where does that belong?
- How does an app add a relation or a field to an entity from a module? A field works today when the module takes it as an argument.
- Does a form know what a reference in an input points to? Today `f.ref()` in an input becomes a plain `uuid` in the document.
- Can a module bring its own screens to the interface format, as it brings entities to the spec?
