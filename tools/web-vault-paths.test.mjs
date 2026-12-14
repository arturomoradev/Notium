import test from "node:test";
import assert from "node:assert/strict";
import { locateInVault, samePath, withNewlinesOf } from "../src/lib/vault/paths.ts";

test("locateInVault finds the vault and the relative path", () => {
  const roots = ["E:\\Notes\\Work", "/home/a/Vault/"];
  // Notes sit directly in notes/ on disk; the app names them notes/markdown/….
  assert.deepEqual(locateInVault("e:\\notes\\work\\notes\\A.md", roots), {
    root: "E:\\Notes\\Work",
    rel: "notes/markdown/A.md",
  });
  // A user folder called "markdown" inside notes/.
  assert.deepEqual(locateInVault("/home/a/Vault/notes/markdown/b.md", roots), {
    root: "/home/a/Vault/",
    rel: "notes/markdown/markdown/b.md",
  });
  assert.deepEqual(locateInVault("/home/a/Vault/attachments/x.png", roots), {
    root: "/home/a/Vault/",
    rel: "attachments/x.png",
  });
  // A sibling folder sharing the prefix is not inside the vault.
  assert.equal(locateInVault("E:\\Notes\\Work2\\a.md", roots), null);
  assert.equal(locateInVault("C:\\Downloads\\a.md", roots), null);
});

test("withNewlinesOf keeps the opened file's line endings", () => {
  assert.equal(withNewlinesOf("a\r\nb", "a\nb\nc"), "a\r\nb\r\nc");
  assert.equal(withNewlinesOf("a\nb", "a\nb"), "a\nb");
});

test("samePath ignores separators, trailing slashes and case", () => {
  assert.ok(samePath("E:\\Notes\\Work\\", "e:/notes/work"));
  assert.ok(!samePath("E:\\Notes\\Work", "E:\\Notes\\Work2"));
});
