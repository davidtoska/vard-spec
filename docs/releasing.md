# Releasing a version

Everything is released under a git tag. What the numbers mean is in [stability](stability.md#versions).

1. Set the version in `package.json`, and the version and date in `CHANGELOG.md`. Say which version of vard-format it builds on.
2. Run `pnpm check`. If `api.txt` or an expected document has changed, a person must have approved it.
3. Push to `main`, and wait for CI to pass.
4. Tag that commit, and push the tag:

   ```sh
   git tag -a v0.2.0 -m "vard-spec 0.2.0"
   git push origin v0.2.0
   ```

5. To publish on npm, do it from the tag with `pnpm publish`. vard-format must be there first, and `package.json` must name its version instead of a tag on GitHub.

**A tag is never moved or deleted**, and a published version is never replaced. A mistake is fixed in a new version.

## Moving to a newer vard-format

Change the tag in `package.json`, run `pnpm install` and `pnpm check`. If the conformance apps have changed, `test/apps` must be changed the same way. A new key in the format needs a way to write it here, and a line in `docs/diff.md` if `vard diff` treats it in its own way. Until then it is reported as `CHANGED`.
