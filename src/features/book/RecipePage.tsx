import { Link } from "react-router";
import type { BookRecipe } from "../../lib/types";
import { minutes } from "../../lib/format";
import { Amount, ItemText, MeasureBar, StepsNote } from "../measure/MeasureBar";
import { useMeasured } from "../measure/store";
import { frac } from "../measure/units";
import { FamilyRatings } from "../ratings/FamilyRatings";
import { ChapterLabel } from "./PageBlocks";
import { GoesWellWith } from "../pairings/GoesWellWith";
import { EditLink } from "./EditLink";
import { SourceLine } from "./SourceLine";
import { RecipePhoto } from "./RecipePhoto";
import { AllergyWarning } from "../tastes/TasteBits";
import { OriginBadge, WeMadeItButton } from "../passport/Origin";
import { ContentsPage } from "./Contents";
import { WeeknightBadges } from "../../components/Weeknight";

interface Props {
  recipe: BookRecipe;
  pageNumber: number;
  /** Phone pages hide the in-page cook button because a sticky one sits at the bottom of the screen. */
  showCookButton: boolean;
  /** Two ingredient columns only when the page is wide enough. */
  wideIngredients?: boolean;
}

/** One recipe rendered as a "Display mode" book page. */
export function RecipePage(props: Props) {
  return props.recipe.contents ? <ContentsPage recipe={props.recipe} pageNumber={props.pageNumber} /> : <Recipe {...props} />;
}

function Recipe({ recipe, pageNumber, showCookButton, wideIngredients }: Props) {
  const notes = recipe.family_notes ?? [];
  const measured = useMeasured(recipe);

  return (
    <article className="recipe-page relative flex min-h-full flex-col bg-paper px-5 pt-6 pb-8 sm:px-8 sm:pt-8">
      {/* Chapter label and Edit button */}
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <ChapterLabel recipe={recipe} />
        </div>
        <EditLink recipeId={recipe.id} title={recipe.title} />
      </div>

      <h2 className="mt-2 text-[2rem] leading-tight font-semibold text-balance sm:text-[2.5rem] short:text-[2rem]">{recipe.title}</h2>
      <WeeknightBadges tags={recipe.weeknight_tags} size="lg" className="mt-3" />
      <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
        <OriginBadge key={recipe.id} recipe={recipe} />
      </div>

      {/* Meta strip */}
      <dl className="mt-5 grid grid-cols-4 divide-x divide-rule rounded-xl border border-rule bg-paper-deep/50 text-center">
        {[
          ["Serves", measured.servings ? frac(Math.round(measured.servings * 2) / 2) : "—"],
          ["Prep", minutes(recipe.prep_min)],
          ["Cook", minutes(recipe.cook_min)],
          ["Total", minutes(recipe.total_min)],
        ].map(([label, value]) => (
          <div key={label} className="px-1 py-2.5">
            <dt className="text-xs font-semibold uppercase tracking-wider text-ink-soft">{label}</dt>
            <dd className="mt-0.5 font-display text-lg leading-snug font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4">
        <MeasureBar recipe={recipe} />
      </div>

      <AllergyWarning recipe={recipe} className="mt-4" />

      <RecipePhoto recipe={recipe} variant="phone" />

      {/* Ingredients */}
      <section className="mt-7">
        <h3 className="border-b-2 border-accent pb-1 text-2xl font-semibold">Ingredients</h3>
        <ul className={`mt-3 gap-x-8 ${wideIngredients ? "md:columns-2" : ""}`}>
          {recipe.ingredients.map((_, i) => {
            const m = measured.line(i);
            return (
              <li key={i} className="flex break-inside-avoid gap-3 border-b border-dotted border-rule py-2">
                <span className="w-24 shrink-0 font-semibold text-accent">
                  <Amount m={m} />
                </span>
                <span className="min-w-0 break-words">
                  <ItemText m={m} />
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Method */}
      <section className="mt-7">
        <h3 className="border-b-2 border-accent pb-1 text-2xl font-semibold">Method</h3>
        <div className="mt-2 empty:hidden">
          <StepsNote recipe={recipe} />
        </div>
        <ol className="mt-3 space-y-4">
          {recipe.steps.map((s) => (
            <li key={s.n} className="flex gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent font-display text-base font-semibold text-paper">
                {s.n}
              </span>
              <p className="pt-0.5 leading-relaxed">{measured.text(s.text)}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Family notes */}
      <section className="mt-8 rounded-xl border-2 border-dashed border-cook/50 bg-[#FFF9EF] p-4">
        <h3 className="font-display text-xl font-semibold text-cook">Family notes</h3>
        {notes.length === 0 && !recipe.notes ? (
          <p className="mt-1 text-ink-soft italic">No notes yet — the first time we cook it, write down what we changed.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {recipe.notes
              ?.split(/\r?\n/)
              .filter((line) => line.trim())
              .map((line, i) => <li key={`r${i}`}>{line}</li>)}
            {notes.map((n) => <li key={n.id}>{n.body}</li>)}
          </ul>
        )}
      </section>

      <div className="mt-6 empty:hidden">
        <GoesWellWith recipe={recipe} />
      </div>

      <div className="mt-6 empty:hidden">
        <FamilyRatings recipeId={recipe.id} recipe={recipe} />
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3 empty:hidden">
        {showCookButton && (
          <Link to={`/cook/${recipe.id}`} className="btn-cook">
            Start cooking
          </Link>
        )}
        <WeMadeItButton key={recipe.id} recipe={recipe} />
      </div>

      <p className="mt-auto pt-6 text-center font-display text-sm text-ink-soft">— {pageNumber} —</p>
      <div className="flex justify-center text-sm text-ink-soft empty:hidden">
        <SourceLine recipe={recipe} />
      </div>
    </article>
  );
}
