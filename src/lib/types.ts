export interface Ingredient {
  qty: string | null;
  unit: string | null;
  item: string;
  prep: string | null;
}

export interface Step {
  n: number;
  text: string;
  timer_sec: number | null;
}

/** Shape returned by the extract-recipe Edge Function. */
export interface Extraction {
  title: string;
  servings: number | null;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: Ingredient[];
  steps: Step[];
  /** Tips, substitutions and serving ideas — saved to recipes.notes and shown in Family notes */
  notes: string | null;
  suggested_chapter: string | null;
  tags: string[];
  serving_suggestions: string[];
  extraction_method?: "json-ld" | "page-text" | "photo" | "pdf" | "video" | "text" | "web-fetch";
  /** Read from a YouTube video's description: the video, to credit and link */
  video?: { url: string; title: string; creator: string };
  /** Where the dish is from: a two-letter country code and how to say it ("Sichuan, China") */
  origin_country?: string | null;
  origin_label?: string | null;
  /** ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead (src/lib/weeknight.ts) */
  weeknight_tags?: string[];
  /** Photos only: fields Claude wasn't sure it read correctly, e.g. { field: "ingredients.2.qty", note: "Could be 1/2 or 1/4" }
   *  (lists count from 0). */
  uncertain?: { field: string; note: string }[];
  /** Pasted text and photos only: the blog, cookbook or magazine and web address they show */
  source_name?: string | null;
  source_url?: string | null;
}

/** Where a recipe came from: a link and/or a name, or the photos of the original card (in the recipe-sources bucket). */
export interface RecipeSource {
  kind: "url" | "photo" | "pdf";
  url: string | null;
  storage_path: string | null;
  /** Photos: "1/2", "2/2" … (their order) */
  page_range: string | null;
  /** The credit's own name, when it has one (otherwise the site's name is shown) */
  source_name?: string | null;
}

export interface Chapter {
  id: string;
  name: string;
  colour: string;
  sort_order: number;
  /** "favourites" = filled automatically from family ratings; recipes are never filed in it. */
  auto?: string | null;
}

export interface FamilyNote {
  id: string;
  body: string;
  created_at: string;
}

export interface RecipeRow {
  id: string;
  household_id: string;
  chapter_id: string | null;
  variation_name?: string | null;
  title: string;
  description: string | null;
  servings: number | null;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: Ingredient[];
  steps: Step[];
  notes: string | null;
  tags: string[];
  created_at: string;
  updated_at?: string;
  created_by?: string | null;
  /** Set while the recipe is in the Dungeon (hidden from the book); null otherwise. */
  dungeon_at?: string | null;
  dungeon_reason?: string | null;
  dungeon_by?: string | null;
  /** "Our result" photo: its place in the recipe-photos bucket, and when it was taken (or added). */
  hero_image_path?: string | null;
  hero_image_at?: string | null;
  /** Where the dish is from (cooking passport): a two-letter country code, how to say it ("Sichuan, China"),
   *  and one kid-friendly fun fact with the page it was checked against. */
  origin_country?: string | null;
  origin_label?: string | null;
  origin_fact?: string | null;
  origin_fact_source?: string | null;
  /** ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead (src/lib/weeknight.ts) */
  weeknight_tags?: string[];
}

export interface BookRecipe extends RecipeRow {
  chapters: Chapter | null;
  family_notes: FamilyNote[];
  /** Set on the extra copy shown in Family Favourites: a unique key, and the recipe's own chapter. */
  favouriteCopy?: { key: string; homeChapter: Chapter | null };
  /** Not a recipe but the page that opens a chapter (`colour` set), or in Cuisine view a country (null = "Around
   *  the world"). `contents` lists the recipes that follow it. */
  divider?: { colour?: string; country: string | null; continent: string | null };
  /** Not a recipe but a list: the Contents at the front of the book, or what's in a chapter or country. */
  contents?: ContentsRow[];
  /** Link to show the "Our result" photo (private bucket, so it's a signed link). */
  heroUrl?: string;
  /** Where it came from (link, or photos of the original card). */
  recipe_sources?: RecipeSource[];
}

/** One line of the book's Contents. */
export type ContentsRow =
  /** Cuisine view: a continent */
  | { kind: "group"; text: string }
  /** A chapter or country. `index`: the place in the book to go to when it's tapped (none: just a heading) */
  | { kind: "section"; text: string; colour: string; index: number | undefined }
  | { kind: "recipe"; title: string; variation: string | null; tags: string[]; country: string | null; favourite: boolean; index: number }
  | { kind: "empty" };

/** A saved earlier version of a recipe (what it looked like before an edit). */
export interface RecipeVersion {
  id: string;
  version_n: number;
  changed_at: string;
  changed_by: string | null;
  snapshot: RecipeRow;
}

/** Someone in the household who can be rated for — with or without a login. */
export interface FamilyMember {
  id: string;
  display_name: string;
  is_kid: boolean;
  sort_order: number;
  /** The login this name belongs to, if any (a kid can only rate as this name) */
  profile_id?: string | null;
}

/** One family member's rating of one recipe. */
export interface Rating {
  recipe_id: string;
  member_id: string;
  stars: number;
  comment: string | null;
}

export interface Profile {
  id: string;
  household_id: string;
  display_name: string;
  role: Role;
  /** Set when the login was made (or its password reset) with a temporary password */
  must_change_password?: boolean;
}

export type Role = "owner" | "editor" | "kid" | "viewer";
