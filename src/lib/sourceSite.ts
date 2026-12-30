import type { RecipeSource } from "./types";

/** How well-known recipe sites write their own name; any other site shows its address ("example.com"). */
const NAMES: Record<string, string> = {
  "recipetineats.com": "RecipeTin Eats",
  "alexandracooks.com": "Alexandra's Kitchen",
  "allrecipes.com": "Allrecipes",
  "bbcgoodfood.com": "BBC Good Food",
  "bonappetit.com": "Bon Appétit",
  "budgetbytes.com": "Budget Bytes",
  "cafedelites.com": "Cafe Delites",
  "cookieandkate.com": "Cookie and Kate",
  "damndelicious.net": "Damn Delicious",
  "delish.com": "Delish",
  "epicurious.com": "Epicurious",
  "food.com": "Food.com",
  "food52.com": "Food52",
  "foodnetwork.com": "Food Network",
  "gimmesomeoven.com": "Gimme Some Oven",
  "halfbakedharvest.com": "Half Baked Harvest",
  "jamieoliver.com": "Jamie Oliver",
  "justonecookbook.com": "Just One Cookbook",
  "kingarthurbaking.com": "King Arthur Baking",
  "cooking.nytimes.com": "NYT Cooking",
  "loveandlemons.com": "Love and Lemons",
  "maangchi.com": "Maangchi",
  "natashaskitchen.com": "Natasha's Kitchen",
  "olivemagazine.com": "Olive Magazine",
  "onceuponachef.com": "Once Upon a Chef",
  "pinchofyum.com": "Pinch of Yum",
  "ricardocuisine.com": "Ricardo",
  "sallysbakingaddiction.com": "Sally's Baking Addiction",
  "seriouseats.com": "Serious Eats",
  "simplyrecipes.com": "Simply Recipes",
  "skinnytaste.com": "Skinnytaste",
  "smittenkitchen.com": "Smitten Kitchen",
  "spendwithpennies.com": "Spend With Pennies",
  "tasteofhome.com": "Taste of Home",
  "thekitchn.com": "The Kitchn",
  "thewoksoflife.com": "The Woks of Life",
  "youtube.com": "YouTube",
  "youtu.be": "YouTube",
};

export interface Credit { url: string | null; name: string; video: boolean }

function siteOf(link: string | null | undefined): { url: string; host: string } | null {
  let u: URL;
  try {
    u = new URL(link ?? "");
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  return { url: u.href, host: u.hostname.toLowerCase().replace(/^(www|m)\./, "") };
}

export const isVideoLink = (link: string | null | undefined) => NAMES[siteOf(link)?.host ?? ""] === "YouTube";

/** Where a recipe came from: the page first, then its video. A name without a link counts; only real web links do. */
export function credits(sources: Pick<RecipeSource, "kind" | "url" | "source_name">[]): Credit[] {
  const out: Credit[] = [];
  for (const s of sources) {
    if (s.kind !== "url") continue;
    const site = siteOf(s.url);
    const name = s.source_name?.trim() || (site && (NAMES[site.host] ?? site.host));
    if (name) out.push({ url: site?.url ?? null, name, video: isVideoLink(s.url) });
  }
  return out.sort((a, b) => Number(a.video) - Number(b.video));
}

/** A typed or read web address as a full link ("smittenkitchen.com/pie" works too); null when it isn't one. */
export function tidyLink(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text || /\s/.test(text)) return null;
  const site = siteOf(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) ? text : `https://${text}`);
  return site && /\.[a-z][a-z0-9-]+$/i.test(site.host) && !new URL(site.url).username ? site.url : null;
}

/** What to say about a link that can't be used; null when it's fine or empty. */
export const linkProblem = (raw: string): string | null =>
  raw.trim() && !tidyLink(raw) ? "That link doesn't look like a web address. Fix it or clear it." : null;

export const tidySourceName = (raw: string | null | undefined): string => (raw ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
