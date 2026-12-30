import { test } from "node:test";
import assert from "node:assert/strict";
import { isCheckPage, likelyPrintLink, openPage, openPrintView, printLinks } from "../supabase/functions/_shared/recipePage.ts";

const lookup = async () => [] as string[];
/** A pretend internet: address -> its answers in turn (the last one repeats). */
function web(pages: Record<string, (() => Response)[]>) {
  const opened: string[] = [];
  const headers: Record<string, string>[] = [];
  const fetcher = (async (u: URL, init: RequestInit) => {
    const n = opened.filter((o) => o === u.href).length;
    opened.push(u.href);
    headers.push(init.headers as Record<string, string>);
    const answers = pages[u.href];
    if (!answers) throw new Error(`nothing at ${u.href}`);
    return answers[Math.min(n, answers.length - 1)]();
  }) as unknown as typeof fetch;
  return { opened, headers, opts: { fetcher, lookup, waitMs: 1 } };
}
const page = (html: string) => () => new Response(html, { headers: { "content-type": "text/html" } });
const no = (status: number) => () => new Response("no", { status });
const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });
const CHECK = "<html><head><title>Just a moment...</title></head></html>";
const U = new URL("https://blog.com/orzo-al-limone/");

test("a refused page is asked for once more, with a browser's headers", async () => {
  for (const status of [403, 429]) {
    const w = web({ [U.href]: [no(status), page("<p>stew</p>")] });
    assert.equal((await openPage(U, w.opts)).html, "<p>stew</p>");
    assert.equal(w.opened.length, 2);
    assert.ok(w.headers.every((h) => /Mozilla/.test(h["User-Agent"]) && h.Accept && h["Accept-Language"]));
  }
  const w = web({ [U.href]: [no(403)] });
  assert.deepEqual(await openPage(U, w.opts), { html: "", trouble: "blocked", status: 403 });
  assert.equal(w.opened.length, 2, "never more than twice");
});

test("a robot check counts as blocked; missing pages and broken sites don't", async () => {
  const trouble = async (a: () => Response) => (await openPage(U, web({ [U.href]: [a] }).opts)).trouble;
  assert.equal(await trouble(page(CHECK)), "blocked");
  assert.equal(await trouble(page("")), "blocked", "says OK, but sends nothing");
  const picture = () => new Response("x", { headers: { "content-type": "image/jpeg" } });
  assert.equal(await trouble(picture), "blocked", "a picture instead of the page");
  const photo = new URL("https://blog.com/orzo.jpg");
  assert.equal((await openPage(photo, web({ [photo.href]: [picture] }).opts)).trouble, undefined, "a link to a photo is just that");
  assert.equal(await trouble(no(404)), "missing");
  assert.equal(await trouble(no(500)), "down");
  assert.equal((await openPage(U, web({}).opts)).trouble, "down");
  assert.ok(!isCheckPage("<title>Lemon orzo</title>"));
});

test("finds the page's own print view", () => {
  const find = (html: string) => printLinks(html, U.href);
  assert.deepEqual(find('<a href="/wprm_print/orzo" class="x"><span>Print</span></a><a href="https://www.blog.com/wprm_print/orzo">Print Recipe</a>').length, 2);
  assert.deepEqual(find('<a href="https://blog.com/orzo-al-limone/print/123/">🖨</a>'), ["https://blog.com/orzo-al-limone/print/123/"]);
  assert.deepEqual(find('<a href="/p/9">Print this recipe</a>'), ["https://blog.com/p/9"]);
  assert.deepEqual(find('<a href="#print">Print</a><a href="javascript:window.print()">Print</a><a href="https://other.com/print/">Print</a><a href="/blueprint">Blueprint</a><a href="/orzo-al-limone/#r">Print</a>'), []);
  assert.equal(likelyPrintLink(U), "https://blog.com/wprm_print/orzo-al-limone");
  assert.equal(likelyPrintLink(new URL("https://blog.com/?p=12")), null);
});

test("reads the print view, but never a wrong page", async () => {
  const P = "https://blog.com/wprm_print/orzo-al-limone";
  const good = "<h1>Orzo</h1> Ingredients: 1 lemon";
  const view = (answers: Record<string, (() => Response)[]>, html = "") => openPrintView(U, html, U.href, web(answers).opts);
  assert.equal(await view({ [P]: [page(good)] }), good);
  assert.equal(await view({ [P]: [to("/"), page(good)], "https://blog.com/": [page(good)] }), null, "sent to the front page");
  assert.equal(await view({ [P]: [no(403)] }), null);
  assert.equal(await view({ [P]: [page(CHECK)] }), null);
  assert.equal(await view({}, '<a href="/wprm_print/a">Print</a><a href="/wprm_print/b">Print</a>'), null, "two recipes on the page");
  assert.equal(await view({ "https://blog.com/wprm_print/a": [page(good)] }, '<a href="/wprm_print/a">Print</a>'), good);
});
