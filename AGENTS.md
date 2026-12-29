# vard-spec

The TypeScript language for writing [vard/1](https://github.com/davidtoska/vard-format) documents, and the `vard` command. The format is defined in vard-format. Nothing here may add to it or interpret it differently.

## Where things are

- `src/fields.ts`, `conditions.ts`, `policy.ts`, `builders.ts`: what people write.
- `src/compile.ts`: turns it into a document. Unknown keys must follow along, so that the validator rejects them.
- `src/diff.ts`, `policy-diff.ts`: what a change means.
- `src/cli.ts`: the `vard` command.
- `test/apps`: the apps of the standard's conformance tests, written in this language.

## Working here

- Run `pnpm check` before you finish.
- When in doubt, `diff` reports `review`. Never make a change to access look safe because it is hard to analyse.
- A new shortcut must give a document that a person can review. Do not hide who gets access.
- `examples/tasks/vard.json` is generated. Run `pnpm example`.
- To use a newer format, change the commit of `vard-format` in `package.json` and run `pnpm install`.

## Needs a person's approval

- A change that `vard diff` reports as `review`, in the example or in any app.
- Giving clients that are not people access by default.
