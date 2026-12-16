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

export interface Credit { url: string; name: string; video: boolean }

/** The web pages a recipe came from: the page first, then its video. Only real web links count. */
export function credits(sources: Pick<RecipeSource, "kind" | "url">[]): Credit[] {
  const out: Credit[] = [];
  for (const s of sources) {
    if (s.kind !== "url" || !s.url) continue;
    let u: URL;
    try {
      u = new URL(s.url);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    const name = NAMES[host] ?? host;
    out.push({ url: u.href, name, video: name === "YouTube" });
  }
  return out.sort((a, b) => Number(a.video) - Number(b.video));
}
