import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

/**
 * Full-screen viewer for the original photos of a recipe. Tap the photo to zoom in (to the spot you
 * tapped) and drag to look around; tap again to fit it to the screen. Pinch-zoom works too.
 * Arrows (buttons or keys) move between photos; Escape or × closes.
 */
export function PhotoViewer({ photos, start = 0, title, onClose }: {
  photos: string[];
  start?: number;
  title: string;
  onClose: () => void;
}) {
  const [i, setI] = useState(Math.min(start, photos.length - 1));
  const [zoomed, setZoomed] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const many = photos.length > 1;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function go(step: number) {
    setZoomed(false);
    setI((cur) => (cur + step + photos.length) % photos.length);
  }

  function toggleZoom(e: MouseEvent<HTMLImageElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const fx = (e.clientX - box.left) / box.width;
    const fy = (e.clientY - box.top) / box.height;
    setZoomed((z) => !z);
    if (!zoomed) {
      // Once the zoomed photo is drawn, scroll so the tapped spot is in the middle.
      requestAnimationFrame(() => {
        const s = scroller.current;
        const img = s?.querySelector("img");
        if (!s || !img) return;
        s.scrollLeft = fx * img.offsetWidth - s.clientWidth / 2;
        s.scrollTop = fy * img.offsetHeight - s.clientHeight / 2;
      });
    }
  }

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${title}: original photo`} className="fixed inset-0 z-50 flex flex-col bg-[#14100c] text-paper">
      <div className="flex items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <p className="min-w-0 flex-1 truncate font-semibold">
          {title}
          {many && <span className="font-normal text-paper/70"> · photo {i + 1} of {photos.length}</span>}
        </p>
        <span className="hidden text-sm text-paper/70 sm:inline">{zoomed ? "Tap to fit" : "Tap the photo to zoom"}</span>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close"
          className="tap grid place-items-center rounded-full text-3xl hover:bg-paper/10">×</button>
      </div>
      <div ref={scroller} className={`min-h-0 flex-1 ${zoomed ? "overflow-auto" : "grid place-items-center overflow-hidden p-2"}`}
        style={{ touchAction: "pan-x pan-y pinch-zoom" }}>
        <img
          key={photos[i]}
          src={photos[i]}
          alt={`Original recipe, photo ${i + 1}`}
          onClick={toggleZoom}
          className={zoomed ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain"}
          style={zoomed ? { width: "max(250%, 1400px)" } : undefined}
        />
      </div>
      {many && (
        <div className="flex justify-center gap-3 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => go(-1)} className="tap rounded-xl border border-paper/40 px-5 font-semibold hover:bg-paper/10">
            ‹ Previous
          </button>
          <button type="button" onClick={() => go(1)} className="tap rounded-xl border border-paper/40 px-5 font-semibold hover:bg-paper/10">
            Next ›
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
