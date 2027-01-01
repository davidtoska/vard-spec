# Getting started

You need Node.js 22.18 or newer. It runs TypeScript directly, so there is nothing to set up for that.

## 1. Install

```sh
npm install --save-dev --save-exact github:davidtoska/vard-spec#v0.3.0
```

The package is not on npm yet, so it is fetched from GitHub and built on your machine. With pnpm you must first allow it to run its build. pnpm prints the line to add.

## 2. Write a spec

Make the file `service.vard.ts`:

```ts
import { allow, command, defineService, entity, f, view, write } from "vard-spec";

const Note = entity("Note", {
  fields: { text: f.string().maxLength(2000) },
  visibility: { row: allow.owner(), open: ["version", "text"] },
});

export default defineService({
  service: { id: "notes", name: "Notes", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
  },
  roles: ["member"],
  entities: [Note],
  views: [view("note.list", { from: Note, fields: ["id", "version", "text"] })],
  commands: [
    command("note.edit", {
      access: allow.owner(),
      input: { note_id: f.ref(Note), text: Note.fields.text },
      target: { entity: Note, by: "note_id", check_version: true },
      writes: [write.update(Note, "text")],
    }),
  ],
});
```

Everyone sees and edits only their own notes.

## 3. Build it

```sh
npx --no-install vard build
```

This checks the spec and writes `vard.json`. To write another file, add `--out build/vard.json`. Try to remove `"version"` from `open`: the build stops, because the view then shows a field nobody may read.

`--no-install` makes sure that you run the installed command, and never another package that happens to be called `vard`.

## 4. See what a change means

Keep the old document, change the spec, and compare:

```sh
cp vard.json old.json
```

Let admins see all notes, with `row: allow.any(allow.owner(), allow.role("admin"))` and `"admin"` in `roles`. Then:

```sh
npx --no-install vard build
npx --no-install vard diff old.json vard.json
```

```text
Someone may see or do more. A person should approve this (2)
  ROLE_ADDED /roles
  ACCESS_WIDENED /entities/Note/visibility/row
```

The real output also explains each line.

## 5. Let CI guard it

Commit both files, and run this for every pull request:

```sh
npx --no-install vard build --check
git show origin/main:vard.json | npx --no-install vard diff - vard.json --fail-on review
```

The first line fails when `vard.json` is not up to date, and the second when somebody gets more access. CI must have fetched the main branch.

## Next

- [Guide](guide.md): the whole language.
- [Why it is like this](decisions.md).
- [Introduction to vard/1](https://github.com/davidtoska/vard-format/blob/main/docs/introduction.md): the document that comes out.
