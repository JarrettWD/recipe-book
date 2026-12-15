// Allergy matching. Run with `npm test` (Node's own test runner, nothing to install).
import { test } from "node:test";
import assert from "node:assert/strict";
import { allergyNote, cantCheck, COMMON_ITEMS, someoneWontEat, verdictFor } from "../src/features/tastes/match.ts";

const member = { id: "m", display_name: "Test", is_kid: true, sort_order: 0, profile_id: null };
const profile = (allergies: string[], wont_eat: string[] = []) => ({ member_id: "m", loves: [], dislikes: [], wont_eat, allergies, note: null });

function flagged(allergy: string, ingredient: string): boolean {
  const text = `Family dinner\n${ingredient}`;
  const hit = verdictFor(member, profile([allergy]), text).hits.allergies.length > 0;
  // The wheel, recipe ideas and Moose use this one: the two must always agree.
  assert.equal(someoneWontEat(text, [profile([allergy])]), hit);
  return hit;
}
const yes = (allergy: string, ...foods: string[]) => foods.forEach((f) => assert.ok(flagged(allergy, f), `"${allergy}" should warn about "${f}"`));
const no = (allergy: string, ...foods: string[]) => foods.forEach((f) => assert.ok(!flagged(allergy, f), `"${allergy}" should not warn about "${f}"`));

test("the reviewer's examples", () => {
  yes("Tree nuts", "almond flour");
  yes("Milk", "butter");
  yes("Wheat", "all-purpose flour");
  yes("Shrimp", "prawns");
  yes("Nuts", "pesto");
  yes("Gluten", "egg roll wrappers");
});

test("every allergen and food on the list we agreed", () => {
  yes("Tree nuts", "almonds", "cashews", "pecans", "walnuts", "hazelnuts", "pistachios", "pesto", "marzipan", "praline", "pine nuts", "Brazil nuts");
  for (const a of ["Milk", "Dairy"]) yes(a, "unsalted butter", "heavy cream", "cream cheese", "Greek yogurt", "ghee", "whey powder", "casein");
  for (const a of ["Wheat", "Gluten"])
    yes(a, "all purpose flour", "bread flour", "cake flour", "breadcrumbs", "panko breadcrumbs", "pasta", "couscous", "dark soy sauce", "egg roll wrappers", "wonton wrappers", "panko");
  yes("Shellfish", "shrimp", "king prawns", "crab meat", "lobster tails", "scallops");
  yes("Fish", "anchovy paste", "anchovies", "Worcestershire sauce", "fish sauce");
  yes("Eggs", "egg", "egg yolks", "mayonnaise");
  yes("Peanuts", "roasted peanuts", "unsweetened natural peanut butter", "satay sauce");
  yes("Soy", "soy sauce", "tofu", "edamame", "miso paste");
  yes("Sesame", "white sesame seeds", "tahini", "hummus");
  yes("Mustard", "Dijon", "yellow mustard", "mustard seeds");
  for (const a of ["Sulphites", "Sulfites"]) yes(a, "red wine", "dried apricots", "white wine vinegar");
});

test("typed-in allergies find their group", () => {
  yes("Prawns", "shrimp");
  yes("almonds", "walnuts");
  yes("Lactose intolerant", "milk");
  yes("Celiac", "barley");
  yes("Nut allergy (severe)", "cashew butter", "peanuts");
  yes("Allergic to peanuts", "peanut oil");
  yes("tree-nuts", "pecans");
  yes("Cow's milk", "parmesan");
  yes("Cow’s milk", "parmesan");
  yes("Salmon", "tuna");
  yes("cheese", "butter");
  yes("Wheat flour", "spaghetti");
  yes("milk & eggs", "butter", "egg whites");
  yes("Dairy, sesame and soy", "cheddar", "tahini", "tofu");
  yes("Seafood", "cod", "clams");
  yes("half and half", "butter");
});

test("things that only sound like the allergen are left alone", () => {
  no("Milk", "coconut milk", "oat milk", "peanut butter", "cream of tartar", "butternut squash", "dairy-free butter", "vegan cream cheese", "butter lettuce");
  no("Tree nuts", "nutmeg", "coconut milk", "peanut butter", "doughnuts", "water chestnuts", "roasted peanuts");
  no("Peanuts", "pine nuts", "almonds", "nutmeg");
  no("Wheat", "rice flour", "almond flour", "rice noodles", "corn tortillas", "gluten-free flour", "gluten-free all-purpose flour", "buckwheat flour", "tamari");
  no("Gluten", "gluten free soy sauce", "ginger ale", "cornstarch", "potatoes");
  no("Eggs", "eggplant", "flax eggs");
  no("Shellfish", "oyster mushrooms", "scalloped potatoes", "pasta shells");
  no("Fish", "chicken");
});

test("an exception for one allergen never hides another", () => {
  yes("Tree nuts", "almond milk", "almond butter", "cashew cream", "dairy-free almond yogurt");
  yes("Peanuts", "dairy-free peanut butter", "mixed nuts");
  yes("Soy", "soy milk", "gluten-free soy sauce");
  yes("Milk", "coconut milk or whole milk", "dairy-free milk or milk", "gluten-free butter cookies", "lactose-free milk");
  yes("Wheat", "gluten-free or plain flour", "almond flour and all-purpose flour");
  yes("Eggs", "egg roll wrappers");
});

test("an allergy we have no list for is never silent", () => {
  assert.deepEqual(cantCheck(profile(["Kiwi", "Milk"])), ["Kiwi"]);
  assert.deepEqual(cantCheck(profile(["milk and kiwi"])), ["kiwi"]);
  assert.deepEqual(cantCheck(profile(["???"])), ["???"]);
  assert.deepEqual(cantCheck(undefined), []);
  yes("Kiwi", "2 kiwis"); // still looked for by name
  no("Kiwi", "apple");
  yes("milk and kiwi", "butter", "kiwi");
});

test("every chip on the Tastes page can be checked", () => {
  for (const item of COMMON_ITEMS) assert.deepEqual(cantCheck(profile([item])), [], item);
  yes("Onions", "shallots");
  yes("Raisins", "sultanas");
  yes("Tomatoes", "passata");
});

test("the warning says where, and why", () => {
  assert.equal(allergyNote("Shrimp", "prawns"), " (shellfish): in prawns");
  assert.equal(allergyNote("Fish", "Worcestershire sauce"), ": in Worcestershire sauce");
  assert.equal(allergyNote("Peanuts", "roasted peanuts"), "");
  // The ingredient is more use than the recipe's name.
  const v = verdictFor(member, profile(["Wheat"]), "Grandpa's Pancakes\nsalt\nall purpose flour");
  assert.equal(v.allergyIn.Wheat, "all purpose flour");
  assert.equal(verdictFor(member, profile(["Wheat"]), "Grandpa's Pancakes\nsalt").allergyIn.Wheat, "Grandpa's Pancakes");
});

test("won't eat, loves and doesn't like work as before", () => {
  const wont = (item: string, food: string) => verdictFor(member, profile([], [item]), food).hits.wont_eat.length > 0;
  assert.ok(wont("Mushrooms", "cremini mushrooms"));
  assert.ok(!wont("Olives", "olive oil"));
  assert.ok(!wont("Fish", "Worcestershire sauce"));
  assert.ok(!wont("Milk", "butter")); // not drinking milk isn't refusing butter
});
