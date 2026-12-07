// i18n checks: both dictionaries cover the same keys with the same {placeholders}, and backend
// and server errors are translated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { es } from "../src/lib/i18n/es.ts";
import { en } from "../src/lib/i18n/en.ts";
import { lang } from "../src/lib/i18n/index.ts";
import { localizeMessage } from "../src/lib/i18n/errors.ts";

const placeholders = (s) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

test("es and en have the same keys and placeholders", () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
  for (const key of Object.keys(es)) {
    assert.equal(placeholders(en[key]), placeholders(es[key]), key);
    assert.ok(en[key].trim(), `empty English text for ${key}`);
  }
});

// Expected texts are English: skipped where Node reports a Spanish locale.
test("backend and server errors are translated", { skip: lang !== "en" }, () => {
  assert.equal(
    localizeMessage("io error: The server rejected 3 changes; they're still pending"),
    "The server rejected 3 changes; they're still pending",
  );
  // A server deployed before the English messages still answers in Spanish.
  const http = localizeMessage(
    'Server https://sync.example.com responded with HTTP error 401: {"error":"No autorizado"}',
  );
  assert.match(
    http,
    /^The server https:\/\/sync\.example\.com answered with error 401: Unauthorized token/,
  );
  assert.equal(localizeMessage("something unexpected"), "something unexpected");
});
