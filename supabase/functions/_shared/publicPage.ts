// Fetches a public web page. Links come from anywhere, so every address is checked before it's opened:
// the link itself and every redirect after it. Addresses inside a private network are refused.
// Runs in Deno (Edge Functions) and in Node (tests/publicPage.test.ts).

/** The address isn't a public web page. */
export class PrivateAddressError extends Error {}
/** The page is bigger than we read. */
export class TooLargeError extends Error {}

const MAX_REDIRECTS = 6;

function privateV4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** True for an IP address that isn't on the public internet. */
export function privateIp(ip: string): boolean {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return privateV4(ip);
  // IPv6: only ordinary public addresses (2000::/3), and not the ones that wrap an IPv4 address.
  const s = ip.toLowerCase();
  return !/^[23][0-9a-f]{3}:/.test(s) || /^2002:/.test(s) || /^2001:(0{1,4})?:/.test(s) || /^2001:0?db8:/.test(s);
}

/** Why this address can't be opened, or null when it's fine. (URL has already turned 0x7f.1 into 127.0.0.1.) */
export function refuseAddress(u: URL): string | null {
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Only http(s) links work.";
  const h = u.hostname.toLowerCase().replace(/\.+$/, "");
  const isV4 = /^\d+\.\d+\.\d+\.\d+$/.test(h);
  if (
    h.startsWith("[") || (isV4 && privateV4(h)) ||
    !h.includes(".") || /\.(localhost|local|internal|intranet|lan|home|corp|arpa)$/.test(h)
  ) return "That address isn't a public web page.";
  return null;
}

type Lookup = (host: string) => Promise<string[]>;

/** The IP addresses a name leads to; none when this server can't look names up. */
const lookUp: Lookup = async (host) => {
  // deno-lint-ignore no-explicit-any
  const resolve = (globalThis as any).Deno?.resolveDns;
  if (!resolve || /^[\d.]+$/.test(host)) return [];
  const signal = AbortSignal.timeout(4000);
  const found = await Promise.allSettled([resolve(host, "A", { signal }), resolve(host, "AAAA", { signal })]);
  return found.flatMap((f) => (f.status === "fulfilled" ? (f.value as string[]) : []));
};

async function checkAddress(u: URL, lookup: Lookup) {
  const why = refuseAddress(u);
  if (why) throw new PrivateAddressError(why);
  if ((await lookup(u.hostname)).some(privateIp)) throw new PrivateAddressError("That address isn't a public web page.");
}

async function readUpTo(res: Response, max: number, cut: boolean): Promise<string> {
  const decoder = new TextDecoder();
  const reader = res.body?.getReader();
  if (!reader) return "";
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (size > max) {
      await reader.cancel().catch(() => {});
      if (cut) return text;
      throw new TooLargeError("That page is too large to read.");
    }
  }
}

export interface Page {
  status: number;
  ok: boolean;
  /** Where it ended up, after any redirects */
  url: string;
  /** "text/html", or "" when the site doesn't say */
  type: string;
  /** Empty when the site answered with an error */
  html: string;
}

export async function fetchPublicPage(
  start: URL,
  opts: { maxBytes: number; timeoutMs: number; /** Too big: keep the first part instead of refusing */ cut?: boolean; fetcher?: typeof fetch; lookup?: Lookup },
): Promise<Page> {
  const signal = AbortSignal.timeout(opts.timeoutMs);
  const get = opts.fetcher ?? fetch;
  let u = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await checkAddress(u, opts.lookup ?? lookUp);
    const res = await get(u, {
      redirect: "manual", // so that each new address is checked before it's opened
      signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-CA,en-US;q=0.9,en;q=0.8",
        "Upgrade-Insecure-Requests": "1",
      },
    });
    const next = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get("location") : null;
    if (next) {
      await res.body?.cancel().catch(() => {});
      u = new URL(next, u);
      continue;
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!res.ok) await res.body?.cancel().catch(() => {});
    return { status: res.status, ok: res.ok, url: u.href, type, html: res.ok ? await readUpTo(res, opts.maxBytes, !!opts.cut) : "" };
  }
  throw new Error("Too many redirects");
}

/** "&#233;" and friends. A number that isn't a real character (broken pages have them) becomes "�". */
export function decodeEntities(s: string): string {
  const char = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "�");
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#8217;|&rsquo;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => char(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => char(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}
