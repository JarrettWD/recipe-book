import { useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PhotoError, setRecipePhoto, timingLine, type PhotoProgress, type PhotoTimings } from "../lib/photos";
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

type Status =
  | { kind: "idle" }
  | { kind: "working"; progress: PhotoProgress }
  | { kind: "done"; timings: PhotoTimings }
  | { kind: "failed"; message: string; details: string };

const STEPS = [
  ["reading", "Reading photo"],
  ["shrinking", "Shrinking"],
  ["uploading", "Uploading"],
  ["saving", "Saving"],
] as const;

/**
 * Two buttons: "Take photo" opens the camera straight away (capture="environment", the back camera);
 * "Choose from gallery" opens the photo picker. Laptops and tablets without a camera ignore
 * `capture` and show a normal file picker. While a photo is added, a floating panel shows each step
 * (with the upload percentage), then how long each took; a failure shows the real error with
 * "Copy details". The panel floats, so nothing on a book page changes size.
 */
export function PhotoPickerButtons({ recipe, onDone, look, cameraLabel = "Take photo" }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const s = LOOKS[look];

  async function picked(from: Source, input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    setSource(from);
    setBusy(true);
    showStatus({ kind: "working", progress: { stage: "reading" } });
    try {
      const result = await setRecipePhoto(recipe, file, (progress) => showStatus({ kind: "working", progress }));
      console.info(`Photo added: ${timingLine(result.timings)} | ${result.timings.original} → ${result.timings.result} (${result.timings.method})`);
      showStatus({ kind: "done", timings: result.timings });
      onDone(result); // may swap these buttons for the photo; the panel lives on its own
    } catch (e) {
      const err = e instanceof PhotoError ? e : new PhotoError(String((e as Error)?.message ?? e));
      showStatus({ kind: "failed", message: err.message, details: err.details });
    } finally {
      setSource(null);
      setBusy(false);
      input.value = ""; // choosing the same photo again still counts
    }
  }

  const button = (from: Source, label: string, Icon: typeof CameraIcon, ref: React.RefObject<HTMLInputElement | null>) => (
    <button type="button" className={s.btn} disabled={busy} aria-busy={source === from || undefined}
      onClick={() => ref.current?.click()}>
      {source === from ? (
        <span aria-hidden className={`pointer-events-none shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${s.icon}`} />
      ) : (
        <Icon className={s.icon} />
      )}
      <span className={`pointer-events-none min-w-0 ${s.label}`}>{source === from ? "Adding photo…" : label}</span>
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
    </>
  );
}

/*
 * The progress panel has its own little React root on <body>, so it stays up (showing "Done" and the
 * timings) even when the buttons that started it are swapped for the new photo.
 */
let panelRoot: Root | null = null;
let hideTimer: number | undefined;
function showStatus(status: Status) {
  if (!panelRoot) {
    const el = document.createElement("div");
    document.body.append(el);
    panelRoot = createRoot(el);
  }
  window.clearTimeout(hideTimer);
  // "Done" stays up a few seconds so the timings can be read, then tidies itself away.
  if (status.kind === "done") hideTimer = window.setTimeout(() => showStatus({ kind: "idle" }), 6000);
  panelRoot.render(status.kind === "idle" ? null : <ProgressPanel status={status} onClose={() => showStatus({ kind: "idle" })} />);
}

function ProgressPanel({ status, onClose }: { status: Exclude<Status, { kind: "idle" }>; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const current = status.kind === "working" ? status.progress.stage : status.kind === "done" ? "done" : null;
  const order = ["reading", "shrinking", "uploading", "saving", "done"];
  const at = current ? order.indexOf(current) : -1;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Older browsers: select a hidden textarea and copy that.
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
  }

  return (
    <div
      role={status.kind === "failed" ? "alert" : "status"}
      aria-live="polite"
      className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-lg rounded-2xl bg-ink p-4 text-paper shadow-xl"
    >
      {status.kind === "failed" ? (
        <>
          <p className="flex items-start gap-2 font-semibold">
            <CameraIcon className="mt-0.5 size-5" /> {status.message}
          </p>
          {status.details && (
            <pre className="mt-2 max-h-32 overflow-auto rounded-lg bg-paper/10 p-2 text-xs whitespace-pre-wrap text-paper/80">
              {status.details}
            </pre>
          )}
          <div className="mt-3 flex gap-2">
            <button type="button" className="tap flex-1 rounded-xl bg-paper px-4 font-semibold text-ink"
              onClick={() => copy(`${status.message}\n\n${status.details}`)}>
              {copied ? "Copied ✓" : "Copy details"}
            </button>
            <button type="button" className="tap rounded-xl border border-paper/40 px-5 font-semibold" onClick={onClose}>
              OK
            </button>
          </div>
        </>
      ) : (
        <>
          <ol className="space-y-1.5">
            {STEPS.map(([key, label], i) => {
              const state = at > i ? "done" : at === i ? "now" : "later";
              const p = status.kind === "working" && key === "uploading" ? status.progress : null;
              return (
                <li key={key} className={`flex items-center gap-2 ${state === "later" ? "text-paper/45" : ""}`}>
                  <span aria-hidden className="grid size-5 shrink-0 place-items-center">
                    {state === "done" ? "✓" : state === "now" ? (
                      <span className="size-4 animate-spin rounded-full border-2 border-paper border-t-transparent" />
                    ) : "·"}
                  </span>
                  <span className="font-semibold">{label}{state === "now" ? "…" : ""}</span>
                  {p && state === "now" && (
                    <span className="ml-auto tabular-nums">
                      {p.attempt === 2 && <span className="mr-2 text-paper/70">retrying</span>}
                      {p.percent ?? 0}%
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          {status.kind === "working" && status.progress.stage === "uploading" && (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper/20" aria-hidden>
              <div className="h-full rounded-full bg-paper transition-[width]" style={{ width: `${status.progress.percent ?? 0}%` }} />
            </div>
          )}
          {status.kind === "done" && (
            <p className="mt-2 text-sm text-paper/80">
              <strong className="text-paper">Done</strong> in {(status.timings.totalMs / 1000).toFixed(1)} s — {timingLine(status.timings)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
