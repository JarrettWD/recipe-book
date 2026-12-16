import { test } from "node:test";
import assert from "node:assert/strict";
import { credits } from "../src/lib/sourceSite.ts";

const link = (url: string | null) => ({ kind: "url" as const, url });

test("a web recipe says where it's from, its video second", () => {
  const c = credits([link("https://youtu.be/abc"), link("https://www.recipetineats.com/beef-stew/#recipe")]);
  assert.deepEqual(c.map((x) => x.name), ["RecipeTin Eats", "YouTube"]);
  assert.equal(c[0].url, "https://www.recipetineats.com/beef-stew/#recipe");
});

test("a site we don't know shows its address", () => {
  assert.equal(credits([link("https://www.some-kitchen.example/pie")])[0].name, "some-kitchen.example");
});

test("no source, a broken link or a script shows nothing", () => {
  assert.deepEqual(credits([]), []);
  assert.deepEqual(credits([link(null), link("not a link"), link("javascript:alert(1)"), { kind: "photo", url: null }]), []);
});
