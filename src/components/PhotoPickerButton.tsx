import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PhotoError, setRecipePhoto } from "../lib/photos";
import { CameraIcon } from "./CameraIcon";

interface Props {
  recipe: { id: string; household_id: string; hero_image_path?: string | null; title: string };
  /** Called once the new photo is saved on the recipe (and any old file is deleted). */
  onDone: (photo: { path: string; at: string; url: string }) => void;
  className: string;
  children: ReactNode;
  busyLabel?: string;
}

/**
 * A button that opens the phone's "take photo / choose from library" sheet (no `capture` attribute,
 * so both are offered), then shrinks, uploads and saves the photo. Errors appear in a floating
 * message so nothing on a book page changes size.
 */
export function PhotoPickerButton({ recipe, onDone, className, children, busyLabel = "Adding photo…" }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function picked(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await setRecipePhoto(recipe, file));
    } catch (e) {
      setError(e instanceof PhotoError ? e.message : `Something went wrong adding the photo: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = ""; // picking the same photo again still counts
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={busy} aria-busy={busy || undefined}
        onClick={() => input.current?.click()}>
        {busy ? (
          <>
            <span aria-hidden className="pointer-events-none size-5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
            {busyLabel}
          </>
        ) : (
          children
        )}
      </button>
      <input ref={input} type="file" accept="image/*" hidden tabIndex={-1}
        aria-label={`Photo for ${recipe.title}`} onChange={(e) => picked(e.target.files?.[0])} />
      {error &&
        createPortal(
          <div role="alert"
            className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-lg items-start gap-3 rounded-2xl bg-ink p-4 text-paper shadow-xl">
            <CameraIcon className="mt-0.5 size-5" />
            <p className="flex-1">{error}</p>
            <button type="button" className="tap -my-2 -mr-2 px-3 font-semibold underline" onClick={() => setError(null)}>
              OK
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
