import type { Chapter } from "./types";

/** The chapter that fills itself with the recipes the family rates 4 stars or more. */
export const FAVOURITES_MIN_AVERAGE = 4;

export function favouritesChapter(chapters: Chapter[]): Chapter | undefined {
  return chapters.find((c) => c.auto === "favourites");
}

/** Chapters a recipe can be filed in (automatic ones like Family Favourites are left out). */
export function pickableChapters(chapters: Chapter[]): Chapter[] {
  return chapters.filter((c) => !c.auto);
}
