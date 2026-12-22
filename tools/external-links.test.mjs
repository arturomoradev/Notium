import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  APP_SCHEMES,
  findBareUrls,
  findLinks,
  linkOver,
  singleUrl,
  toHref,
} from "../src/lib/links/externalLinks.ts";
import { contrast, linkColorOn } from "../src/lib/links/linkColor.ts";
import { maskInline } from "../src/lib/proofread/prose.ts";

/** URLs of `text` as written. */
const urls = (text) => findBareUrls(text).map((u) => text.slice(u.from, u.to));

test("a pasted URL is found whole, with its path, query and fragment", () => {
  for (const url of [
    "https://example.com",
    "http://localhost:5173/a",
    "https://es.wikipedia.org/wiki/Sol_(estrella)",
    "https://x.com/a_b/c-d?q=1&r=a%20b#frag",
    "https://x.com/?token=abc==",
    "https://x.com/a*b/_c_",
    "www.example.com/hola",
    "https://español.es/año",
    "mailto:ana@example.com",
    "tel:+34600000000",
    "spotify:track:123",
    "obsidian://open?vault=a",
  ])
    assert.deepEqual(urls(`mira ${url} aquí`), [url], url);
});

test("what belongs to the sentence stays out of the URL", () => {
  for (const [text, want] of [
    ["Ve a https://x.com/a.", "https://x.com/a"],
    ["(https://x.com/a)", "https://x.com/a"],
    ["(ver https://x.com/a_(b)).", "https://x.com/a_(b)"],
    ["¿https://x.com/a?", "https://x.com/a"],
    ["**https://x.com/a**", "https://x.com/a"],
    ["**https://x.com/a**, y", "https://x.com/a"],
    ["_https://x.com/a_", "https://x.com/a"],
    ["==https://x.com/a==", "https://x.com/a"],
    ["~~https://x.com/a~~", "https://x.com/a"],
    ["Web:https://x.com/a", "https://x.com/a"],
    ["<https://x.com/a>", "https://x.com/a"],
    ['"https://x.com/a"', "https://x.com/a"],
  ])
    assert.deepEqual(urls(text), [want], text);
});

test("text that only looks like a link is left alone", () => {
  for (const text of [
    "https://",
    "www.",
    "tel: 600",
    "nota: algo",
    "hotel:5",
    "a www b",
    "http:/x",
  ])
    assert.deepEqual(urls(text), [], text);
});

test("only web, mail, phone and known app addresses can be opened", () => {
  for (const bad of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ms-msdt:/id",
    "data:text/html,x",
  ]) {
    assert.equal(toHref(bad), null, bad);
    assert.deepEqual(findLinks(`[x](${bad}) ${bad}`), [], bad);
  }
  assert.equal(toHref("www.x.com"), "https://www.x.com");
  assert.equal(toHref("HTTPS://X.com/A"), "https://X.com/A");
});

test("the desktop and mobile app may open the same app schemes", () => {
  const { permissions } = JSON.parse(
    readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"),
  );
  const scope = permissions.find((p) => p.identifier === "opener:allow-open-url").allow;
  assert.deepEqual(
    scope.map((s) => s.url),
    APP_SCHEMES.map((s) => `${s}:*`),
  );
});

test("Markdown links and bare URLs are found once, outside occupied ranges", () => {
  const text = "[Sol](https://w.org/Sol_(estrella)) y https://x.com ![i](https://x.com/i.png)";
  assert.deepEqual(
    findLinks(text, [[text.indexOf("!["), text.length]]).map((l) => [l.label, l.href]),
    [
      ["Sol", "https://w.org/Sol_(estrella)"],
      [undefined, "https://x.com"],
    ],
  );
  assert.equal(findLinks("[https://a.com](https://b.com)").length, 1);
});

test("a URL pasted over text links the text", () => {
  assert.equal(linkOver("mi web", " https://x.com/a\n"), "[mi web](https://x.com/a)");
  assert.equal(linkOver("mi web ", "https://x.com"), "[mi web](https://x.com) ");
  assert.equal(linkOver("Sol", "https://w.org/S_(e)"), "[Sol](https://w.org/S_%28e%29)");
  // Normal pastes: not a lone URL, a URL replacing another, several lines, brackets.
  assert.equal(linkOver("a", "hola"), null);
  assert.equal(linkOver("a", "ver https://x.com"), null);
  assert.equal(linkOver("https://a.com", "https://b.com"), null);
  assert.equal(linkOver("a\nb", "https://b.com"), null);
  assert.equal(linkOver("a]b", "https://b.com"), null);
  assert.equal(singleUrl("https://x.com."), null);
});

test("the link colour reads on the backgrounds of the themes and on a custom one", () => {
  for (const bg of ["#141218", "#282c34", "#282a36", "#000000", "#5a5a5a"])
    assert.ok(contrast(linkColorOn(bg), bg) >= 4.5, bg);
  for (const bg of ["#fef7ff", "#fafafa", "#fffbeb", "#ffffff", "#a0a0a0"])
    assert.ok(contrast(linkColorOn(bg), bg) >= 4.5, bg);
});

test("the proofreader skips app and mail addresses", () => {
  const masked = maskInline("oye spotify:track:1 y mailto:ana@x.com ya");
  assert.equal(masked.replaceAll("\0", ""), "oye  y  ya");
});
