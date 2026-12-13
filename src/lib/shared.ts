/*
 * What another app shared to "Recipes" (see public/share-target.js): the service worker keeps it in a
 * small cache and opens the Import screen, which takes it from here once.
 */
const SHARE_CACHE = "shared-to-import";
const META = "/recipe-book/__shared/meta";

export interface Shared {
  files: File[];
  /** The first web link in what was shared, if any */
  link: string | null;
  title: string;
}

export async function takeShared(): Promise<Shared | null> {
  if (!("caches" in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const metaRes = await cache.match(META);
  if (!metaRes) return null;
  const meta = (await metaRes.json()) as { title: string; text: string; url: string; files: { key: string; name: string; type: string }[] };
  const files: File[] = [];
  for (const f of meta.files ?? []) {
    const res = await cache.match(f.key);
    if (res) files.push(new File([await res.blob()], f.name, { type: f.type || res.headers.get("content-type") || "" }));
  }
  for (const key of await cache.keys()) await cache.delete(key);
  const link = [meta.url, meta.text].join(" ").match(/https?:\/\/[^\s<>"]+/)?.[0] ?? null;
  return { files, link, title: meta.title };
}
