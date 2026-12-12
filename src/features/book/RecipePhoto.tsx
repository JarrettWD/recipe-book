import { createContext, useContext } from "react";
import type { BookRecipe } from "../../lib/types";
import { canEdit, useAuth } from "../../lib/auth";
import { photoDate } from "../../lib/photos";
import { CameraIcon } from "../../components/CameraIcon";
import { PhotoPickerButtons } from "../../components/PhotoPickerButton";

/** Lets a photo added from a page update the book (which re-lays-out its pages). */
export const PhotoChange = createContext<
  (recipeId: string, photo: { hero_image_path: string; hero_image_at: string; heroUrl: string }) => void
>(() => {});

/**
 * The "Our result" photo near the top of a recipe page, with its caption. Everything here has a
 * fixed height (the image box doesn't wait for the picture), so book pages measure the same before
 * and after it loads. Without a photo, owners/editors see "Take photo" and "Choose from gallery" in its place.
 */
export function RecipePhoto({ recipe, variant }: { recipe: BookRecipe; variant: "book" | "phone" }) {
  const { profile } = useAuth();
  const changed = useContext(PhotoChange);
  const book = variant === "book";

  if (!recipe.hero_image_path) {
    if (!canEdit(profile)) return null;
    return (
      <div className={book ? "pt-4" : "mt-5"}>
        <PhotoPickerButtons
          recipe={recipe}
          look={book ? "bar" : "big"}
          onDone={(p) => changed(recipe.id, { hero_image_path: p.path, hero_image_at: p.at, heroUrl: p.url })}
        />
      </div>
    );
  }

  return (
    <figure className={book ? "pt-4" : "mt-5"}>
      <div className={`overflow-hidden rounded-xl border border-rule bg-paper-deep ${book ? "h-44" : "aspect-[4/3]"}`}>
        {recipe.heroUrl ? (
          <img
            src={recipe.heroUrl}
            alt={`Our ${recipe.title}`}
            className="pointer-events-none size-full object-cover"
            decoding="async"
            draggable={false}
          />
        ) : (
          <div className="grid size-full place-items-center text-ink-soft/50">
            <CameraIcon className="size-10" />
          </div>
        )}
      </div>
      <figcaption className="flex h-6 items-end gap-1.5 text-xs text-ink-soft">
        <span className="font-semibold tracking-wider text-cook uppercase">Our result</span>
        {recipe.hero_image_at && <span>· {photoDate(recipe.hero_image_at)}</span>}
      </figcaption>
    </figure>
  );
}
