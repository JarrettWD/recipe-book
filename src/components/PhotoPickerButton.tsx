import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PhotoError, setRecipePhoto } from "../lib/photos";
import { CameraIcon } from "./CameraIcon";
import { GalleryIcon } from "./GalleryIcon";

type Source = "camera" | "gallery";

interface Props {
  recipe: { id: string; household_id: string; hero_image_path?: string | null; title: string };
  /** Called once the new photo is saved on the recipe (and any old file is deleted). */
  onDone: (photo: { path: string; at: string; url: string }) => void;
  /** bar: one slim row (book pages) · big: two tall buttons (phone page, edit screen with no photo) ·
   *  row: two ordinary buttons (edit screen, replacing a photo) */
  look: "bar" | "big" | "row";
  /** Text for the camera button, e.g. "Take new photo" when replacing. */
  cameraLabel?: string;
}

const LOOKS = {
  bar: {
    wrap: "flex h-12 gap-2",
    btn: "tap flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-rule bg-paper-deep/40 px-3 text-base font-semibold whitespace-nowrap text-ink-soft hover:bg-paper-deep",
    icon: "size-5",
    label: "truncate",
  },
  big: {
    wrap: "grid grid-cols-2 gap-2",
    btn: "tap flex h-24 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-rule bg-paper-deep/40 px-2 text-center text-lg leading-tight font-semibold text-ink-soft hover:bg-paper-deep",
    icon: "size-8",
    label: "",
  },
  row: {
    wrap: "grid grid-cols-2 gap-2 sm:flex sm:flex-wrap",
    btn: "btn-ghost min-w-0 gap-2 px-3 text-base leading-tight sm:text-lg",
    icon: "size-5",
    label: "",
  },
};

/**
 * Two buttons: "Take photo" opens the camera straight away (capture="environment", the back camera);
 * "Choose from gallery" opens the photo picker. Laptops and tablets without a camera ignore
 * `capture` and show a normal file picker. The chosen photo is shrunk, uploaded and saved; errors
 * appear in a floating message so nothing on a book page changes size.
 */
export function PhotoPickerButtons({ recipe, onDone, look, cameraLabel = "Take photo" }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const s = LOOKS[look];

  async function picked(source: Source, input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    setBusy(source);
    setError(null);
    try {
      // A photo taken just now with no date of its own is dated today (setRecipePhoto's fallback).
      onDone(await setRecipePhoto(recipe, file));
    } catch (e) {
      setError(e instanceof PhotoError ? e.message : `Something went wrong adding the photo: ${(e as Error).message}`);
    } finally {
      setBusy(null);
      input.value = ""; // choosing the same photo again still counts
    }
  }

  const button = (source: Source, label: string, Icon: typeof CameraIcon, ref: React.RefObject<HTMLInputElement | null>) => (
    <button type="button" className={s.btn} disabled={busy != null} aria-busy={busy === source || undefined}
      onClick={() => ref.current?.click()}>
      {busy === source ? (
        <span aria-hidden className={`pointer-events-none shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${s.icon}`} />
      ) : (
        <Icon className={s.icon} />
      )}
      <span className={`pointer-events-none min-w-0 ${s.label}`}>{busy === source ? "Adding photo…" : label}</span>
    </button>
  );

  return (
    <>
      <div className={s.wrap}>
        {button("camera", cameraLabel, CameraIcon, camera)}
        {button("gallery", "Choose from gallery", GalleryIcon, gallery)}
      </div>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden tabIndex={-1}
        aria-label={`Take a photo for ${recipe.title}`} onChange={(e) => picked("camera", e.currentTarget)} />
      <input ref={gallery} type="file" accept="image/*" hidden tabIndex={-1}
        aria-label={`Choose a photo for ${recipe.title}`} onChange={(e) => picked("gallery", e.currentTarget)} />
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
