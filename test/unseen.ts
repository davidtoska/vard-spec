import assert from "node:assert/strict";
import { test } from "node:test";
import { type VardDocument, validate } from "vard-format";
import { diff } from "../src/index.ts";

/** Changes every single place in a document, and expects diff to say something each time. */
export function nothingUnseen(name: string, doc: VardDocument): void {
  test(`no difference in ${name} goes unseen`, () => {
    const after = structuredClone(doc);
    let edits = 0;
    const compare = (path: string[]) => {
      // Only what the standard accepts can be compared.
      if (!validate(after).valid) return;
      edits++;
      assert.ok(diff(doc, after).length > 0, `nothing said about ${path.join("/")}`);
      assert.ok(diff(after, doc).length > 0, `nothing said about undoing ${path.join("/")}`);
    };
    const visit = (parent: any, path: string[]) => {
      for (const key of Object.keys(parent)) {
        const here = [...path, key];
        if (here[0] === "extensions" || here[0] === "format") continue;
        const old = parent[key];
        for (const other of ["other", 987]) {
          parent[key] = other;
          compare(here);
        }
        parent[key] = old;
        if (Array.isArray(parent)) {
          parent.splice(Number(key), 1);
          compare(here);
          parent.splice(Number(key), 0, old);
        } else if (!(key === "on_delete" && old === "restrict")) {
          // Leaving out on_delete means "restrict", so that is no change.
          delete parent[key];
          compare(here);
          parent[key] = old;
        }
        if (typeof old === "object" && old !== null) visit(old, here);
      }
    };
    visit(after, []);
    assert.deepEqual(after, doc);
    assert.ok(edits > 100, `only ${edits} edits were valid`);
  });
}
