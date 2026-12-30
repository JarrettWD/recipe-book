import { test } from "node:test";
import assert from "node:assert/strict";
import { credits, tidyLink } from "../src/lib/sourceSite.ts";

const link = (url: string | null) => ({ kind: "url" as const, url });

test("a web recipe says where it's from, its video second", () => {
  const c = credits([link("https://youtu.be/abc"), link("https://www.recipetineats.com/beef-stew/#recipe")]);
  assert.deepEqual(c.map((x) => x.name), ["RecipeTin Eats", "YouTube"]);
  assert.equal(c[0].url, "https://www.recipetineats.com/beef-stew/#recipe");
});

test("a site we don't know shows its address", () => {
  assert.equal(credits([link("https://www.some-kitchen.example/pie")])[0].name, "some-kitchen.example");
});

test("a name shows as written, with or without a link", () => {
  assert.deepEqual(credits([{ kind: "url", url: null, source_name: " Nonna's Table " }]), [{ url: null, name: "Nonna's Table", video: false }]);
  assert.equal(credits([{ ...link("https://carolbeecooks.com/orzo"), source_name: "Carol Bee Cooks" }])[0].name, "Carol Bee Cooks");
  assert.equal(credits([{ ...link("javascript:alert(1)"), source_name: "X" }])[0].url, null);
});

test("web addresses are completed; anything else isn't a link", () => {
  assert.equal(tidyLink(" carolbeecooks.com/orzo "), "https://carolbeecooks.com/orzo");
  assert.equal(tidyLink("http://www.blog.co.uk"), "http://www.blog.co.uk/");
  for (const bad of ["", "my grandma", "grandma", "javascript:alert(1)", "https://me:pw@blog.com", "https://1.2.3.4/x", "mailto:a@b.com"]) assert.equal(tidyLink(bad), null, bad);
});

test("no source, a broken link or a script shows nothing", () => {
  assert.deepEqual(credits([]), []);
  assert.deepEqual(credits([link(null), link("not a link"), link("javascript:alert(1)"), { kind: "photo", url: null }]), []);
});
