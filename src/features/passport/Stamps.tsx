import { useEffect, useRef, type CSSProperties } from "react";
import { countryByCode, flagOf } from "./countries";
import { stampDate, type Milestone } from "./api";

/*
 * Passport stamps: each country gets its own ink colour, shape and tilt (the same every time), with its
 * flag, name and the date it was tried. New stamps thump down with a little bounce (not with reduced motion).
 */

const INKS = ["#C2185B", "#1E6FA8", "#D9480F", "#2B8A3E", "#7B3FC4", "#B02A37", "#0B7285", "#A0522D"];
const SHAPES = ["rounded-full aspect-square", "rounded-2xl", "rounded-[46%/28%]", "rounded-md"];

function hash(s: string) {
  let h = 7;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

export function PassportStamp({ country, day, isNew = false, size = "md", className = "" }: {
  country: string;
  day: string;
  isNew?: boolean;
  size?: "md" | "lg";
  className?: string;
}) {
  const c = countryByCode(country);
  const h = hash(country);
  const ink = INKS[h % INKS.length];
  const tilt = ((h >> 3) % 17) - 8;
  const shape = SHAPES[(h >> 6) % SHAPES.length];
  const lg = size === "lg";
  return (
    <div
      className={`stamp ${isNew ? "stamp-in" : ""} relative flex flex-col items-center justify-center border-[5px] border-double bg-white/55 text-center ${shape} ${lg ? "w-56 p-5" : "w-full p-3"} ${className}`}
      style={{ color: ink, borderColor: ink, outline: `2px dashed ${ink}`, outlineOffset: "-11px", "--tilt": `${tilt}deg` } as CSSProperties}
    >
      <span className={`font-bold tracking-[0.3em] ${lg ? "text-xs" : "text-[0.6rem]"}`}>TASTED</span>
      <span aria-hidden className={`leading-none ${lg ? "my-2 text-6xl" : "my-1 text-4xl"}`}>{flagOf(country)}</span>
      <span className={`font-display leading-tight font-bold text-balance uppercase ${lg ? "text-2xl" : "text-sm sm:text-base"}`}>{c?.name ?? country}</span>
      <span className={`mt-0.5 font-semibold tracking-wider ${lg ? "text-sm" : "text-[0.7rem]"}`}>{stampDate(day)}</span>
    </div>
  );
}

const CONFETTI = Array.from({ length: 44 }, (_, i) => ({
  x: Math.round(Math.cos((i / 44) * Math.PI * 2) * (110 + ((i * 37) % 120))),
  y: Math.round(Math.sin((i / 44) * Math.PI * 2) * (90 + ((i * 53) % 110)) + 60),
  r: (i * 73) % 540,
  colour: ["#E0218A", "#9B5DE5", "#00BBF9", "#F15BB5", "#FEE440", "#FFD23F", "#3DDC97"][i % 7],
  delay: (i % 6) * 30,
  round: i % 3 === 0,
}));

/** "Stamped!" with the new stamp, and confetti for a milestone (first stamp, 5, 10, every continent). */
export function Celebration({ name, country, day, reached, onClose }: {
  name: string;
  country: string;
  day: string;
  reached: Milestone[];
  onClose: () => void;
}) {
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const place = countryByCode(country)?.name ?? country;
  const big = reached.length > 0;
  return (
    <div className="fixed inset-0 z-[70] flex overflow-y-auto bg-ink/45 p-3" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="celebrate-title" aria-describedby="celebrate-text"
        className="pop-in relative m-auto w-full max-w-sm rounded-[28px] border-[6px] border-dashed border-[#FFD23F] bg-white px-5 pt-6 pb-5 text-center text-ink shadow-2xl">
        {big && (
          <div aria-hidden className="pointer-events-none absolute top-1/3 left-1/2">
            {CONFETTI.map((c, i) => (
              <span key={i} className={`confetti absolute block ${c.round ? "size-2.5 rounded-full" : "h-3.5 w-2 rounded-sm"}`}
                style={{ background: c.colour, "--x": `${c.x}px`, "--y": `${c.y}px`, "--r": `${c.r}deg`, animationDelay: `${c.delay}ms` } as CSSProperties} />
            ))}
          </div>
        )}
        <div className="flex justify-center">
          <PassportStamp country={country} day={day} isNew size="lg" />
        </div>
        <h3 id="celebrate-title" className="mt-5 font-display text-3xl leading-tight font-bold text-balance text-[#C2185B]">
          {big ? `${reached[0].emoji} ${reached[0].cheer(name)}` : "Stamped!"}
        </h3>
        <div id="celebrate-text" className="mt-2 space-y-1 text-lg">
          {reached.slice(1).map((m) => <p key={m.id} className="font-semibold">{m.emoji} {m.cheer(name)}</p>)}
          <p>{name} has tasted {place}.</p>
        </div>
        <button ref={okRef} type="button" onClick={onClose} className="tap mt-5 h-14 w-full rounded-full bg-[#E0218A] px-6 text-xl font-semibold text-white hover:bg-[#C2185B]">
          Yay! 🎉
        </button>
      </div>
    </div>
  );
}
