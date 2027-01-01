import assert from "node:assert/strict";
import { test } from "node:test";
import { type VardDocument, validate } from "vard-format";
import { diff } from "../src/index.ts";

/** Is there something at this JSON Pointer? */
export const found = (doc: unknown, path: string): boolean => {
  let here: any = doc;
  for (const key of path.split("/").slice(1)) {
    const name = key.replaceAll("~1", "/").replaceAll("~0", "~");
    if (typeof here !== "object" || here === null || !Object.hasOwn(here, name)) return false;
    here = here[name];
  }
  return true;
};

/** Changes every single place in a document, and expects diff to say something each time. */
export function nothingUnseen(name: string, doc: VardDocument): void {
  test(`no difference in ${name} goes unseen`, () => {
    const after = structuredClone(doc);
    let edits = 0;
    const compare = (path: string[]) => {
      // Only what the standard accepts can be compared.
      if (!validate(after).valid) return;
      edits++;
      const changes = diff(doc, after);
      assert.ok(changes.length > 0, `nothing said about ${path.join("/")}`);
      // Every path is a place in one of the two documents.
      for (const c of changes) {
        assert.ok(found(after, c.path) || found(doc, c.path), `${c.code} ${c.path} leads nowhere`);
      }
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
