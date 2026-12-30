// Opens a recipe page for the importer, the way a browser would, and finds its print view.
// Nothing here gets around a site's protections: a site that says no is asked once more, then its own print
// page is tried, and after that the page counts as blocked.
// Runs in Deno (Edge Functions) and in Node (tests/recipePage.test.ts).
import { decodeEntities, fetchPublicPage, PrivateAddressError, TooLargeError, type Page } from "./publicPage.ts";

const MAX_PAGE_BYTES = 3_000_000;

/** Why a page couldn't be opened: the site refuses us, it isn't answering, or there's no such page. */
export type Trouble = "blocked" | "down" | "missing";
export type Opened = { html: string; url: string; /** What the site says it is */ type: string; trouble?: undefined } | { html: ""; url?: undefined; trouble: Trouble; status: number };

type Options = Pick<Parameters<typeof fetchPublicPage>[1], "fetcher" | "lookup"> & { timeoutMs?: number; /** Between the two tries */ waitMs?: number; once?: boolean };

/** "Just a moment…", "Are you a robot?": a check page instead of the recipe. */
export function isCheckPage(html: string): boolean {
  if (html.length > 60_000) return false; // a real page that happens to have the check's script on it
  return /<title>\s*(just a moment|attention required|access denied|are you a (robot|human)|security check|verifying you are human|pardon our interruption)/i.test(html) ||
    /cf-chl-|_cf_chl_opt|px-captcha|captcha-delivery\.com/i.test(html);
}

/** Opens a page; asks once more after a 403 or 429. Throws only for addresses and sizes we never read. */
export async function openPage(u: URL, opts: Options = {}): Promise<Opened> {
  for (let attempt = 1; ; attempt++) {
    let page: Page;
    try {
      page = await fetchPublicPage(u, { maxBytes: MAX_PAGE_BYTES, timeoutMs: opts.timeoutMs ?? 20_000, fetcher: opts.fetcher, lookup: opts.lookup });
    } catch (err) {
      if (err instanceof PrivateAddressError || err instanceof TooLargeError) throw err;
      console.warn(`page: ${(err as Error).message}`);
      return { html: "", trouble: "down", status: 0 };
    }
    if (page.ok) {
      if (page.type && !/html|xml|^text\/plain$/.test(page.type)) {
        // The link is to a picture or a download: not a page to read. But a picture at a page's address is
        // what some sites send instead of the page, to visitors they turn away.
        return /\.[a-z0-9]{2,5}$/i.test(u.pathname) ? { html: "", url: page.url, type: page.type } : { html: "", trouble: "blocked", status: page.status };
      }
      const html = page.html;
      // "OK" with nothing on it: how some sites turn a visitor away without saying so.
      return !html.trim() || isCheckPage(html) ? { html: "", trouble: "blocked", status: page.status } : { html, url: page.url, type: page.type };
    }
    if ((page.status === 403 || page.status === 429) && attempt === 1 && !opts.once) {
      await new Promise((r) => setTimeout(r, opts.waitMs ?? 1500));
      continue;
    }
    const trouble = page.status === 404 || page.status === 410 ? "missing" : page.status >= 500 && page.status !== 503 ? "down" : "blocked";
    return { html: "", trouble, status: page.status };
  }
}

const site = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");

/** Links on the page to its own print view: recipe plugins' print pages, or a link that says "Print". */
export function printLinks(html: string, pageUrl: string): string[] {
  const page = new URL(pageUrl);
  const found = new Set<string>();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,600}?)<\/a>/gi)) {
    const raw = m[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!raw || raw.startsWith("#")) continue;
    let u: URL;
    try {
      u = new URL(decodeEntities(raw), page);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || site(u) !== site(page)) continue;
    u.hash = "";
    if (u.href === page.href) continue; // "Print" that only opens the browser's print window
    const words = decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (/\/wprm_print\/|\/print\/?(\d+\/?)?$|[?&]print(=|&|$)/i.test(u.pathname + u.search) || /^print( (this )?recipe)?$/i.test(words)) found.add(u.href);
  }
  return [...found];
}

/** Where WP Recipe Maker (most recipe blogs) usually keeps the print view, when the page itself won't open. */
export function likelyPrintLink(u: URL): string | null {
  const slug = u.pathname.split("/").filter(Boolean).pop();
  return slug && /^[a-z0-9-]{3,}$/i.test(slug) && /[a-z]/i.test(slug) ? new URL(`/wprm_print/${slug}`, u).href : null;
}

/** The print view of a recipe page, or null. `html` is empty when the page itself wouldn't open. */
export async function openPrintView(u: URL, html: string, pageUrl: string, opts: Options = {}): Promise<string | null> {
  const links = html ? printLinks(html, pageUrl) : [likelyPrintLink(u)].filter((l): l is string => !!l);
  // Several print links: a page of many recipes, and any one of them could be the wrong one.
  if (links.length !== 1) return null;
  try {
    const page = await openPage(new URL(links[0]), { ...opts, timeoutMs: opts.timeoutMs ?? 10_000, once: true });
    if (page.trouble) return null;
    // Sites send a print address they don't know to their front page.
    const path = (s: string) => new URL(s).pathname.replace(/\/$/, "");
    if (!path(page.url).startsWith(path(links[0])) && !/print/i.test(page.url)) return null;
    return /ingredient/i.test(page.html) ? page.html : null;
  } catch {
    return null;
  }
}
