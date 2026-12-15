/*
 * The allergen list: Canada's priority allergens, each with the everyday names it goes by.
 * Used for ALLERGIES only (loves / dislikes / won't eat use the simpler lists in match.ts).
 *
 * The rule of thumb here is "better one warning too many than one too few". Each group has:
 * - names:       what someone might type as the allergy ("Dairy", "Lactose", "Cow's milk")
 * - terms:       foods that are, or are made from, the allergen
 * - allergyOnly: foods that often contain it (Worcestershire sauce has anchovies)
 * - not:         phrases that only sound like it ("coconut milk" isn't milk)
 * - free:        "gluten-free flour" is left out for these words
 *
 * A group's exceptions never affect another group: almond milk isn't dairy, but it IS tree nuts.
 * To add a food, add a word to a list, then run `npm test`.
 */

export interface Rule {
  terms: string[];
  /** Phrases that contain a term but aren't it (e.g. "olive oil" for Olives) */
  not?: string[];
  /** Terms that only count for allergies (hidden ingredients, e.g. anchovy in Worcestershire) */
  allergyOnly?: string[];
  /** "X-free ..." words: "gluten" leaves out "gluten-free flour" */
  free?: string[];
}

export interface Allergen extends Rule {
  /** Plain name, for "almonds (tree nuts): in walnuts" */
  label: string;
  names: string[];
  /** The foods that point to this group when typed as an allergy ("Prawns" -> shellfish). Default: terms. */
  pointers?: string[];
}

const each = (kinds: string[], ...foods: string[]) => foods.flatMap((f) => kinds.map((k) => `${k} ${f}`));

const WHEAT = [
  "wheat", "flour", "bread", "breadcrumb", "bread crumb", "panko", "breading", "cornbread", "flatbread", "gingerbread", "shortbread", "sourdough", "baguette", "brioche",
  "ciabatta", "focaccia", "challah", "bagel", "bun", "roll", "toast", "crouton", "pita", "naan", "roti", "chapati", "paratha", "tortilla", "pretzel", "cracker", "biscuit",
  "matzo", "matzah", "stuffing", "pasta", "spaghetti", "macaroni", "penne", "lasagna", "lasagne", "fettuccine", "fettuccini", "linguine", "linguini", "rigatoni", "rotini",
  "fusilli", "farfalle", "tagliatelle", "pappardelle", "bucatini", "ziti", "cannelloni", "manicotti", "orecchiette", "cavatappi", "vermicelli", "angel hair", "capellini",
  "tortellini", "ravioli", "gnocchi", "orzo", "noodle", "ramen", "udon", "soba", "chow mein", "lo mein", "couscous", "bulgur", "semolina", "durum", "farina", "farro", "spelt",
  "kamut", "einkorn", "emmer", "freekeh", "triticale", "seitan", "graham", "pastry", "phyllo", "filo", "fillo", "pie crust", "piecrust", "pie shell", "tart shell", "shortcrust",
  "dough", "pizza", "calzone", "dumpling", "wonton", "won ton", "egg roll", "spring roll", "gyoza", "potsticker", "wrapper", "batter", "tempura", "roux", "cake", "cupcake",
  "cookie", "brownie", "muffin", "scone", "pancake", "waffle", "crepe", "crêpe", "doughnut", "donut", "wafer", "ladyfinger", "streusel", "crumpet", "croissant",
  "soy sauce", "shoyu", "teriyaki", "hoisin",
];
const WHEAT_HIDDEN = [
  "oyster sauce", "worcestershire", "gravy", "bouillon", "stock cube", "stock powder", "cream of mushroom soup", "cream of chicken soup", "cream of celery soup", "condensed soup",
  "surimi", "imitation crab", "meatball", "cereal", "granola", "ponzu", "gochujang", "black bean sauce", "licorice",
];
const NOT_WHEAT = [
  ...each(["rice", "almond", "coconut", "corn", "tapioca", "chickpea", "gram", "potato", "cassava", "buckwheat", "sorghum", "millet", "teff", "quinoa", "arrowroot", "soy", "lentil", "hazelnut", "masa", "amaranth"], "flour"),
  ...each(["rice", "rice stick", "glass", "cellophane", "shirataki", "kelp", "zucchini"], "noodle"),
  ...each(["rice", "chickpea", "lentil"], "pasta"),
  "rice vermicelli", "corn tortilla", "tortilla chip", "corn chip", "rice paper wrapper", "rice paper roll", "rice cake", "bread and butter pickle",
];

const FISH = [
  "fish", "salmon", "tuna", "cod", "haddock", "halibut", "tilapia", "trout", "sardine", "anchovy", "mackerel", "pollock", "pollack", "sole", "snapper", "bass", "seabass", "branzino",
  "arctic char", "catfish", "basa", "herring", "kipper", "pike", "perch", "pickerel", "walleye", "whitefish", "swordfish", "mahi", "eel", "unagi", "monkfish", "grouper", "barramundi",
  "carp", "turbot", "flounder", "hake", "rockfish", "sturgeon", "smelt", "lox", "ahi", "caviar", "roe", "tobiko", "bonito", "dashi", "bottarga", "surimi", "imitation crab",
  "nam pla", "nuoc mam", "gefilte",
];
const FISH_HIDDEN = [
  "worcestershire", "caesar dressing", "caesar salad", "puttanesca", "tapenade", "remoulade", "rémoulade", "furikake", "ponzu", "kimchi", "curry paste", "pad thai", "seafood", "ceviche",
  "bouillabaisse", "cioppino", "paella",
];

const SHELLFISH = [
  "shellfish", "crustacean", "mollusc", "mollusk", "shrimp", "prawn", "crab", "lobster", "langoustine", "scampi", "crawfish", "crayfish", "krill", "scallop", "clam", "mussel", "oyster",
  "squid", "calamari", "octopus", "cuttlefish", "abalone", "conch", "whelk", "cockle", "snail", "escargot", "clamato", "belacan", "xo sauce",
];
const SHELLFISH_HIDDEN = ["surimi", "kimchi", "curry paste", "seafood", "ceviche", "bouillabaisse", "cioppino", "paella", "laksa", "tom yum"];

const CHEESE = [
  "cheese", "parmesan", "parmigiano", "parm", "cheddar", "mozzarella", "bocconcini", "burrata", "feta", "ricotta", "gouda", "edam", "brie", "gruyere", "gruyère", "mascarpone", "pecorino",
  "romano", "asiago", "halloumi", "provolone", "monterey jack", "pepper jack", "swiss", "emmental", "colby", "camembert", "havarti", "manchego", "cotija", "stilton", "roquefort",
  "gorgonzola", "boursin", "queso", "paneer", "quark", "velveeta",
];
const MILK = [
  "milk", "dairy", "lactose", "casein", "caseinate", "whey", "lactalbumin", "butter", "buttermilk", "butterfat", "ghee", "cream", "crème fraîche", "creme fraiche", "half and half",
  "yogurt", "yoghurt", "yogourt", "kefir", "skyr", "labneh", "curd", "custard", "gelato", "dulce de leche", "alfredo", "béchamel", "bechamel", "tzatziki", "raita", ...CHEESE,
];
const MILK_HIDDEN = [
  "chocolate", "caramel", "butterscotch", "toffee", "fudge", "nougat", "nutella", "pudding", "margarine", "pesto", "ranch", "caesar dressing", "hollandaise", "béarnaise", "bearnaise",
  "brioche", "naan", "puff pastry", "croissant", "pancake mix", "cake mix", "mashed potato",
];

const EGG = [
  "egg", "yolk", "albumen", "albumin", "ovalbumin", "lysozyme", "meringue", "mayonnaise", "mayo", "aioli", "hollandaise", "béarnaise", "bearnaise", "custard", "quiche", "frittata",
  "omelette", "omelet", "carbonara", "eggnog", "french toast", "tartar sauce", "tartare sauce",
];
const EGG_HIDDEN = [
  "caesar dressing", "ranch", "remoulade", "rémoulade", "noodle", "wonton", "won ton", "fresh pasta", "tortellini", "ravioli", "brioche", "challah", "ladyfinger", "sponge cake",
  "pound cake", "angel food", "tiramisu", "macaron", "marshmallow", "nougat", "surimi", "imitation crab", "tempura",
];

const TREE_NUTS = [
  "tree nut", "nut", "almond", "cashew", "pecan", "walnut", "hazelnut", "filbert", "pistachio", "macadamia", "pignoli", "pinenut", "praline", "marzipan", "nutella", "gianduja",
  "frangipane", "amaretto", "amaretti", "macaron", "pesto", "romesco", "baklava", "nougat", "orgeat", "dukkah",
];
/** Nuts that aren't peanuts ("nut" on its own could be) */
const NAMED_NUTS = each(["tree", "pine", "brazil", "macadamia", "hickory", "cashew", "pecan", "pistachio", "hazel", "cola", "kola", "tiger", "corn", "soy"], "nut");

const ALL: Record<string, Allergen> = {
  milk: {
    label: "milk",
    names: ["milk", "dairy", "lactose", "cow's milk", "cows milk", "cow milk", "milk protein", "casein", "whey", "cheese", "butter", "cream", "yogurt"],
    terms: MILK,
    allergyOnly: MILK_HIDDEN,
    not: [
      ...each(["coconut", "almond", "oat", "soy", "soya", "rice", "cashew", "hemp", "macadamia", "hazelnut", "pea", "flax"], "milk", "cream", "yogurt", "yoghurt"),
      ...each(["peanut", "almond", "cashew", "nut", "hazelnut", "pistachio", "sunflower", "sunflower seed", "seed", "soy", "apple", "pumpkin", "cocoa", "cacao", "shea"], "butter"),
      "cream of tartar", "cream of coconut", "butter bean", "butter lettuce", "bread and butter pickle", "bean curd", "cheesecloth", "swiss chard", "romano bean",
    ],
    // Not "lactose": lactose-free milk still has milk protein.
    free: ["dairy", "milk", "vegan"],
  },
  egg: {
    label: "egg",
    names: ["egg", "egg white", "egg yolk"],
    terms: EGG,
    allergyOnly: EGG_HIDDEN,
    not: ["egg replacer", "flax egg", "chia egg", ...each(["rice", "glass", "zucchini"], "noodle")],
    free: ["egg", "vegan"],
  },
  treeNuts: {
    label: "tree nuts",
    names: ["tree nut", "treenut"],
    terms: TREE_NUTS,
    allergyOnly: ["mole", "korma", "granola", "muesli", "trail mix", "mortadella", "satay"],
    not: ["tiger nut", "corn nut", "soy nut"],
    free: ["nut", "tree nut"],
  },
  peanuts: {
    label: "peanuts",
    names: ["peanut", "groundnut"],
    terms: ["peanut", "groundnut", "arachis", "nut", "satay"],
    allergyOnly: ["mole", "pad thai", "kung pao", "trail mix", "granola", "nougat", "praline", "marzipan"],
    not: NAMED_NUTS,
    free: ["nut", "peanut"],
  },
  wheat: {
    label: "wheat",
    names: ["wheat", "triticale", "flour", "bread", "pasta", "semolina", "spelt", "durum"],
    terms: WHEAT,
    allergyOnly: [...WHEAT_HIDDEN, "beer"],
    not: [...NOT_WHEAT, "oat flour", "ginger beer", "root beer"],
    free: ["gluten", "wheat"],
  },
  gluten: {
    label: "gluten",
    names: ["gluten", "celiac", "coeliac", "celiac disease", "coeliac disease"],
    terms: ["gluten", "barley", "rye", "malt", "oat", "oatmeal", "beer", "ale", "lager", "stout", ...WHEAT],
    pointers: ["gluten", "barley", "rye", "malt", "oat", "oatmeal", "beer"],
    allergyOnly: WHEAT_HIDDEN,
    not: [...NOT_WHEAT, "ginger beer", "root beer", "ginger ale"],
    free: ["gluten"],
  },
  shellfish: {
    label: "shellfish",
    names: ["shellfish", "crustacean", "mollusc", "mollusk"],
    terms: SHELLFISH,
    allergyOnly: SHELLFISH_HIDDEN,
    not: ["oyster mushroom", "crab apple"],
    free: ["shellfish"],
  },
  fish: {
    label: "fish",
    names: ["fish", "finned fish", "fin fish"],
    terms: FISH,
    allergyOnly: FISH_HIDDEN,
    not: ["goldfish cracker", "swedish fish"],
    free: ["fish"],
  },
  soy: {
    label: "soy",
    names: ["soy", "soya", "soybean", "soy bean", "soya bean"],
    terms: ["soy", "soya", "soybean", "tofu", "bean curd", "edamame", "miso", "tamari", "shoyu", "tempeh", "natto", "okara", "yuba", "teriyaki", "hoisin", "ponzu", "doenjang", "gochujang", "textured vegetable protein", "tvp"],
    allergyOnly: ["oyster sauce", "worcestershire", "black bean sauce", "lecithin", "bouillon", "stock cube", "stock powder", "vegetable protein", "surimi", "imitation crab"],
    free: ["soy", "soya"],
  },
  sesame: {
    label: "sesame",
    names: ["sesame", "sesame seed"],
    terms: ["sesame", "tahini", "tahina", "hummus", "houmous", "za'atar", "zaatar", "furikake", "halva", "halvah", "gomasio", "gomashio", "dukkah", "baba ganoush", "baba ghanoush", "togarashi", "everything bagel", "benne"],
    allergyOnly: ["falafel"],
    free: ["sesame"],
  },
  mustard: {
    label: "mustard",
    names: ["mustard", "mustard seed"],
    terms: ["mustard", "dijon", "piccalilli"],
    allergyOnly: ["mayonnaise", "mayo", "vinaigrette", "salad dressing", "caesar dressing", "curry powder", "barbecue sauce", "bbq sauce", "pickle", "relish"],
    free: ["mustard"],
  },
  sulphites: {
    label: "sulphites",
    names: ["sulphite", "sulfite", "sulphur dioxide", "sulfur dioxide"],
    terms: ["sulphite", "sulfite", "metabisulphite", "metabisulfite", "bisulphite", "bisulfite", "sulphur dioxide", "sulfur dioxide", "wine"],
    pointers: ["sulphite", "sulfite", "metabisulphite", "metabisulfite"],
    allergyOnly: [
      "vinegar", "balsamic", "beer", "cider", "sherry", "marsala", "vermouth", "champagne", "prosecco", "mirin", "port",
      ...each(["dried"], "fruit", "apricot", "cranberry", "cherry", "mango", "apple", "fig", "coconut"),
      "raisin", "sultana", "currant", "prune", "molasses", "lemon juice", "lime juice", "grape juice", "maraschino", "sauerkraut", "horseradish", "dijon", "pickle", "pickled", "relish",
      "sun-dried tomato", "shrimp", "prawn", "instant potato", "shredded coconut",
    ],
    free: ["sulphite", "sulfite"],
  },
};

export const ALLERGENS: Allergen[] = Object.values(ALL);

/** Names that mean more than one group. "Nuts" could mean either kind, so it checks both. */
export const COMBINED: Record<string, Allergen[]> = {
  nut: [ALL.treeNuts, ALL.peanuts],
  seafood: [ALL.fish, ALL.shellfish],
};
