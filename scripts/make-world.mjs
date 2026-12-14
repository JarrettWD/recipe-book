// Turns Natural Earth 1:110m countries (public domain) into the passport's map files.
// Download: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson
// Usage: node scripts/make-world.mjs <countries.geojson> src/features/passport
//   world.json    country outlines: [{ c: "FR", d: "M...Z" }]
//   countries.ts  every country: code, name, continent and where its pin goes
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [, , src, outDir] = process.argv;
const geo = JSON.parse(readFileSync(src, "utf8"));

// Plain lon/lat map, Antarctica left off: x = lon + 180 (0..360), y = 84 - lat (0..144).
const TOP = 84;
const r = (n) => Math.round(n * 10) / 10;
const pt = ([lon, lat]) => [r(lon + 180), r(TOP - lat)];
const names = new Intl.DisplayNames(["en"], { type: "region" });
const NAME_FIX = {
  CD: "DR Congo", CG: "Congo", MM: "Myanmar", PS: "Palestine", CI: "Côte d'Ivoire", FK: "Falkland Islands",
  TF: "French Southern Lands", US: "United States", GB: "United Kingdom", VA: "Vatican City",
};
const nameOf = (code, fallback) => (NAME_FIX[code] ?? names.of(code) ?? fallback).replace(/ & /g, " and ").replace(/’/g, "'");

function ring(coords) {
  const pts = [];
  for (const c of coords) {
    const p = pt(c);
    const last = pts[pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  if (pts.length < 3) return "";
  return "M" + pts.map((p) => `${p[0]} ${p[1]}`).join("L") + "Z";
}

const shapes = [];
const countries = [];
for (const f of geo.features) {
  const p = f.properties;
  if (p.CONTINENT === "Antarctica" || p.CONTINENT === "Seven seas (open ocean)") continue;
  const code = [p.ISO_A2_EH, p.ISO_A2, p.WB_A2].find((x) => x && /^[A-Z]{2}$/.test(x));
  if (!code) continue; // e.g. disputed areas without a code
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  const d = polys.map((poly) => poly.map(ring).join("")).join("");
  if (!d) continue;
  shapes.push({ c: code, d });
  const [x, y] = pt([p.LABEL_X, p.LABEL_Y]);
  countries.push({ code, name: nameOf(code, p.NAME), continent: p.CONTINENT, x, y, onMap: true });
}

// Small countries the 1:110m map leaves out: a pin (lon, lat) but no outline.
const SMALL = [
  ["SG", "Asia", 103.82, 1.35], ["MT", "Europe", 14.45, 35.9], ["MU", "Africa", 57.55, -20.25],
  ["BH", "Asia", 50.55, 26.05], ["BB", "North America", -59.55, 13.15], ["MV", "Asia", 73.5, 3.2],
  ["SC", "Africa", 55.45, -4.65], ["AD", "Europe", 1.55, 42.55], ["MC", "Europe", 7.42, 43.74],
  ["LI", "Europe", 9.55, 47.15], ["SM", "Europe", 12.45, 43.94], ["VA", "Europe", 12.45, 41.9],
  ["GD", "North America", -61.68, 12.12], ["LC", "North America", -60.98, 13.9], ["VC", "North America", -61.2, 13.25],
  ["AG", "North America", -61.8, 17.08], ["DM", "North America", -61.37, 15.42], ["KN", "North America", -62.75, 17.3],
  ["WS", "Oceania", -172.2, -13.75], ["TO", "Oceania", -175.2, -21.15], ["KI", "Oceania", 173, 1.4],
  ["FM", "Oceania", 158.2, 6.9], ["MH", "Oceania", 171.2, 7.1], ["PW", "Oceania", 134.55, 7.5],
  ["TV", "Oceania", 179.2, -8.5], ["NR", "Oceania", 166.93, -0.53], ["CV", "Africa", -23.6, 15.1],
  ["ST", "Africa", 6.6, 0.25], ["KM", "Africa", 43.35, -11.7], ["HK", "Asia", 114.17, 22.3],
  ["BS", "North America", -77.4, 25.03], ["TT", "North America", -61.3, 10.45], ["LU", "Europe", 6.13, 49.6],
  ["CY", "Asia", 33.4, 35.1], ["BN", "Asia", 114.7, 4.5], ["JM", "North America", -77.3, 18.1],
];
const have = new Set(countries.map((c) => c.code));
for (const [code, continent, lon, lat] of SMALL) {
  if (have.has(code)) continue;
  const [x, y] = pt([lon, lat]);
  countries.push({ code, name: nameOf(code, code), continent, x, y, onMap: false });
}
countries.sort((a, b) => a.name.localeCompare(b.name));
shapes.sort((a, b) => a.c.localeCompare(b.c));

writeFileSync(join(outDir, "world.json"), JSON.stringify(shapes));
const rows = countries.map((c) => `  ${JSON.stringify(c)},`).join("\n");
writeFileSync(join(outDir, "countries.ts"), `// Made by scripts/make-world.mjs from Natural Earth's 1:110m countries (public domain, naturalearthdata.com),
// plus a few small countries that map leaves out (a pin, no outline). Map units: x = longitude + 180, y = 84 - latitude.

export type Continent = "Africa" | "Asia" | "Europe" | "North America" | "Oceania" | "South America";
export const CONTINENTS: Continent[] = ["Africa", "Asia", "Europe", "North America", "Oceania", "South America"];

export interface Country {
  code: string;
  name: string;
  continent: Continent;
  /** Where the pin goes on the map */
  x: number;
  y: number;
  /** false: too small for the map's outlines, so only a pin shows */
  onMap: boolean;
}

export const COUNTRIES: Country[] = [
${rows}
];

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));
export const countryByCode = (code: string | null | undefined): Country | undefined => (code ? BY_CODE.get(code.toUpperCase()) : undefined);

/** 🇲🇦 from "MA" (shows as two letters where the system has no flag pictures, e.g. Windows). */
export const flagOf = (code: string): string =>
  /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65)) : "";
`);
console.log(`${shapes.length} outlines, ${Math.round(JSON.stringify(shapes).length / 1024)} KB; ${countries.length} countries`);
console.log("pins only:", countries.filter((c) => !c.onMap).map((c) => c.code).join(" "));
console.log("names:", countries.filter((c) => ["CN", "KR", "KP", "CD", "CZ", "BA", "TW", "XK", "MK", "SZ", "TL", "LA", "SS"].includes(c.code)).map((c) => c.name).join(" | "));
