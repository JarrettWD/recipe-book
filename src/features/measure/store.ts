import { useCallback, useSyncExternalStore } from "react";
import type { Ingredient } from "../../lib/types";
import { convertText, measureIngredient, type Units } from "./units";

/*
 * Which units to show (remembered on this device) and how much one recipe is scaled.
 * Only one recipe is scaled at a time: opening a different recipe puts it back to its own servings.
 * The scale lives in memory, so going from a recipe's page to cook mode keeps it.
 */

const UNITS_KEY = "recipe-units";
function load(): Units {
  try {
    const v = localStorage.getItem(UNITS_KEY);
    return v === "metric" || v === "imperial" ? v : "written";
  } catch {
    return "written";
  }
}

let state: { units: Units; scale: { id: string; factor: number } | null } = { units: load(), scale: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => state;

export function setUnits(units: Units) {
  try {
    localStorage.setItem(UNITS_KEY, units);
  } catch {
    /* private browsing: just not remembered */
  }
  state = { ...state, units };
  emit();
}

export function setFactor(id: string, factor: number) {
  state = { ...state, scale: Math.abs(factor - 1) < 0.001 ? null : { id, factor } };
  emit();
}

/** A different recipe was opened: drop any other recipe's scaling. */
export function keepScaleOnlyFor(id: string | undefined) {
  if (state.scale && state.scale.id !== id) {
    state = { ...state, scale: null };
    emit();
  }
}

/** Changes whenever anything shown would change, so the book can lay its pages out again. */
export function useMeasureKey() {
  const s = useSyncExternalStore(subscribe, snapshot);
  return `${s.units}|${s.scale?.id ?? ""}|${s.scale?.factor ?? 1}`;
}

export function useUnits(): Units {
  return useSyncExternalStore(subscribe, snapshot).units;
}

interface Scalable {
  id: string;
  servings: number | null;
  ingredients: Ingredient[];
}

/** Everything a recipe page needs to show amounts the chosen way. */
export function useMeasured(recipe: Scalable) {
  const s = useSyncExternalStore(subscribe, snapshot);
  const factor = s.scale?.id === recipe.id ? s.scale.factor : 1;
  const units = s.units;
  const line = useCallback((i: number) => measureIngredient(recipe.ingredients[i], factor, units), [recipe.ingredients, factor, units]);
  const text = useCallback((t: string) => convertText(t, units), [units]);
  return {
    factor,
    units,
    scaled: factor !== 1,
    /** null when the recipe doesn't say how many it serves */
    servings: recipe.servings ? recipe.servings * factor : null,
    line,
    text,
  };
}
