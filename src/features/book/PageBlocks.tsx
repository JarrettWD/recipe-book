import { Link } from "react-router";
import type { BookRecipe } from "../../lib/types";
import { minutes } from "../../lib/format";
import { Amount, ItemText, MeasureBar, StepsNote } from "../measure/MeasureBar";
import { useMeasured } from "../measure/store";
import { frac } from "../measure/units";
import { noteItems, type Block } from "./paginate";
import { FamilyRatings } from "../ratings/FamilyRatings";
import { GoesWellWith } from "../pairings/GoesWellWith";
import { EditLink } from "./EditLink";
import { RecipePhoto } from "./RecipePhoto";
import { AllergyWarning } from "../tastes/TasteBits";
import { OriginBadge, WeMadeItButton } from "../passport/Origin";
import { ContentsLine, ContentsTitle } from "./Contents";
import { WeeknightBadges } from "../../components/Weeknight";

/*
 * The pieces a tablet/laptop book page is made of. Spacing uses padding only (no margins),
 * so the heights measured off-screen add up exactly on the real page.
 */

export function BlockView({ block, recipe }: { block: Block; recipe: BookRecipe }) {
  switch (block.kind) {
    case "header":
      return <Header recipe={recipe} />;
    case "allergy":
      return (
        <div className="pt-3 empty:hidden">
          <AllergyWarning recipe={recipe} />
        </div>
      );
    case "photo":
      return <RecipePhoto recipe={recipe} variant="book" />;
    case "running":
      return (
        <div className="flex items-center gap-2 pb-1 text-sm font-semibold tracking-[0.14em] text-ink-soft uppercase">
          <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: recipe.chapters?.colour ?? "#C9B48D" }} />
          <span className="truncate">{recipe.title}</span>
        </div>
      );
    case "ingHeading":
      return <SectionHeading>{block.continued ? "Ingredients, continued" : "Ingredients"}</SectionHeading>;
    case "methodHeading":
      return block.continued ? (
        <SectionHeading>Method, continued</SectionHeading>
      ) : (
        <div>
          <SectionHeading>Method</SectionHeading>
          <div className="empty:hidden">
            <StepsNote recipe={recipe} />
          </div>
        </div>
      );
    case "ing":
      return <IngredientRow recipe={recipe} i={block.i} />;
    case "ingCols":
      return (
        <div className={`grid ${INGREDIENT_GRID} items-start`}>
          {block.cols.map((col, c) => (
            <div key={c}>
              {col.map((i) => (
                <IngredientRow key={i} recipe={recipe} i={i} narrow />
              ))}
            </div>
          ))}
        </div>
      );
    case "step":
      return <StepRow recipe={recipe} i={block.i} />;
    case "notesHeading":
      return (
        <div className={block.continued ? "pt-3" : "pt-7"}>
          <div className={`${NOTES_BOX} rounded-t-xl border-b-0 px-4 pt-4`}>
            <h3 className="font-display text-xl font-semibold text-cook">
              {block.continued ? "Family notes, continued" : "Family notes"}
            </h3>
          </div>
        </div>
      );
    case "noteLine": {
      const item = noteItems(recipe)[block.i];
      return (
        <div className={`${NOTES_BOX} border-y-0 px-4 pt-2`}>
          <p className={item?.placeholder ? "text-ink-soft italic" : ""}>{item?.text}</p>
        </div>
      );
    }
    case "notesEnd":
      return <div aria-hidden className={`${NOTES_BOX} h-[18px] rounded-b-xl border-t-0`} />;
    case "ratings":
      return (
        <div className="pt-3 empty:hidden">
          <FamilyRatings recipeId={recipe.id} recipe={recipe} />
        </div>
      );
    case "pairs":
      return (
        <div className="pt-3 empty:hidden">
          <GoesWellWith recipe={recipe} />
        </div>
      );
    case "cook":
      return (
        <div className="flex flex-wrap items-center gap-3 pt-5">
          <Link to={`/cook/${recipe.id}`} className="btn-cook">
            Start cooking
          </Link>
          <WeMadeItButton key={recipe.id} recipe={recipe} />
        </div>
      );
    case "contentsTitle":
      return <ContentsTitle recipe={recipe} continued={block.continued} />;
    case "contentsRow":
      return <ContentsLine row={recipe.contents![block.i]} continued={block.continued} />;
    case "blank":
      return (
        <div className="grid h-full place-items-center text-center text-ink-soft/60">
          <div>
            <p aria-hidden className="font-display text-4xl">❦</p>
            <p className="mt-2 font-display italic">The Deschamps Kitchen</p>
          </div>
        </div>
      );
  }
}

/** Two equal ingredient columns; the measurer uses the same grid so column widths match exactly. */
export const INGREDIENT_GRID = "grid-cols-2 gap-x-6";

export function IngredientRow({ recipe, i, narrow }: { recipe: BookRecipe; i: number; narrow?: boolean }) {
  const m = useMeasured(recipe).line(i);
  if (narrow) {
    // In a column the amount runs inline so the words get the full column width.
    return (
      <p className="border-b border-dotted border-rule py-1.5 break-words">
        {m.amount && (
          <strong className="font-semibold text-accent">
            <Amount m={m} />{" "}
          </strong>
        )}
        <ItemText m={m} />
      </p>
    );
  }
  return (
    <div className="flex gap-3 border-b border-dotted border-rule py-2">
      <span className="w-24 shrink-0 font-semibold text-accent">
        <Amount m={m} />
      </span>
      <span className="min-w-0 break-words">
        <ItemText m={m} />
      </span>
    </div>
  );
}

function StepRow({ recipe, i }: { recipe: BookRecipe; i: number }) {
  const { text } = useMeasured(recipe);
  const s = recipe.steps[i];
  return (
    <div className="flex gap-3 pt-4">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent font-display text-base font-semibold text-paper">
        {s.n}
      </span>
      <p className="pt-0.5 leading-relaxed">{text(s.text)}</p>
    </div>
  );
}

function SectionHeading({ children }: { children: string }) {
  return (
    <div className="pt-5 pb-1">
      <h3 className="border-b-2 border-accent pb-1 text-2xl font-semibold">{children}</h3>
    </div>
  );
}

function Header({ recipe }: { recipe: BookRecipe }) {
  const { servings } = useMeasured(recipe);
  return (
    <div>
      <ChapterLabel recipe={recipe} />
      <h2 className="pt-2 text-[2.25rem] leading-tight font-semibold text-balance">{recipe.title}</h2>
      <WeeknightBadges tags={recipe.weeknight_tags} size="lg" className="pt-2" />

      {/* Variation area — placeholder until variations are built — and the Edit button */}
      <div className="flex flex-wrap items-center gap-2 pt-3 text-sm">
        <span className="rounded-full border border-ink bg-ink px-3 py-1 font-semibold text-paper">
          {recipe.variation_name ?? "Original"}
        </span>
        <span className="rounded-full border border-dashed border-rule px-3 py-1 text-ink-soft">Variations coming soon</span>
        <span className="ml-auto flex flex-wrap justify-end gap-2">
          <OriginBadge key={recipe.id} recipe={recipe} />
          <EditLink recipeId={recipe.id} title={recipe.title} />
        </span>
      </div>

      <div className="pt-4">
        <dl className="grid grid-cols-4 divide-x divide-rule rounded-xl border border-rule bg-paper-deep/50 text-center">
          {[
            ["Serves", servings ? frac(Math.round(servings * 2) / 2) : "—"],
            ["Prep", minutes(recipe.prep_min)],
            ["Cook", minutes(recipe.cook_min)],
            ["Total", minutes(recipe.total_min)],
          ].map(([label, value]) => (
            <div key={label} className="px-1 py-2.5">
              <dt className="text-xs font-semibold tracking-wider text-ink-soft uppercase">{label}</dt>
              <dd className="pt-0.5 font-display text-lg leading-snug font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="pt-3">
        <MeasureBar recipe={recipe} />
      </div>
    </div>
  );
}

/** "MAINS", or "FAMILY FAVOURITES · FROM MAINS" on a recipe's extra copy in Family Favourites. */
export function ChapterLabel({ recipe }: { recipe: BookRecipe }) {
  const chapter = recipe.chapters;
  const home = recipe.favouriteCopy?.homeChapter;
  return (
    <p className="flex items-center gap-2 text-sm font-semibold tracking-[0.18em] text-accent uppercase">
      <span aria-hidden className="inline-block size-3 shrink-0 rounded-full" style={{ background: chapter?.colour ?? "#C9B48D" }} />
      <span className="min-w-0 truncate">
        {chapter?.name ?? "Uncategorised"}
        {recipe.favouriteCopy && <span className="text-ink-soft"> · from {home?.name ?? "Uncategorised"}</span>}
      </span>
    </p>
  );
}

/** The dashed Family notes box; each notes block draws its own slice of it. */
const NOTES_BOX = "border-2 border-dashed border-cook/50 bg-[#FFF9EF]";

/** The page "shell": cream paper, fixed size, never scrolls. */
export function PaperPage({
  pageNumber,
  children,
  contentRef,
  foot,
}: {
  pageNumber: number | null;
  children?: React.ReactNode;
  contentRef?: React.Ref<HTMLDivElement>;
  /** Small print beside the page number (where the recipe came from). It takes no room from the page. */
  foot?: React.ReactNode;
}) {
  return (
    <div className="paper flex h-full flex-col overflow-hidden px-8 pt-7 pb-2">
      <div ref={contentRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
      <div className="grid h-8 shrink-0 grid-cols-[1fr_auto_1fr] gap-2 text-sm text-ink-soft">
        {/* The links are taller than this strip, so they're easy to tap: they reach into the page's edge. */}
        <div className="-mt-1 -mb-2 flex h-11 items-center">{foot}</div>
        <p className="pt-2 text-center font-display">{pageNumber != null ? `— ${pageNumber} —` : ""}</p>
      </div>
    </div>
  );
}
