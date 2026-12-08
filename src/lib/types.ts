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
  extraction_method?: "json-ld" | "page-text";
}

export interface Chapter {
  id: string;
  name: string;
  colour: string;
  sort_order: number;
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
}

export interface BookRecipe extends RecipeRow {
  chapters: Chapter | null;
  family_notes: FamilyNote[];
}

/** Someone in the household who can be rated for — with or without a login. */
export interface FamilyMember {
  id: string;
  display_name: string;
  is_kid: boolean;
  sort_order: number;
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
  role: "owner" | "editor" | "kid";
}
