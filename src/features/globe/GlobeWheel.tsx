import { forwardRef } from "react";
import { flagOf, type Country } from "../passport/countries";

/*
 * The game-show globe wheel (our own design): bold wedges in red, gold, royal blue, purple, green and
 * orange with a flag and country name each, pegs on the rim, a gold rim full of marquee bulbs, and a
 * star hub. Drawn as SVG, so nothing is downloaded.
 */

export const WEDGE_COLOURS = ["#D62839", "#F5B700", "#1D4ED8", "#7B2CBF", "#1E9E4A", "#F77F00"];
const TEXT_ON = (fill: string) => (fill === "#F5B700" ? "#3A2200" : "#FFFFFF");
export const BULBS = 32;
const R = 200; // wedges
const at = (r: number, deg: number): [number, number] => {
  const t = (deg * Math.PI) / 180;
  return [r * Math.sin(t), -r * Math.cos(t)];
};

/** Splits a name into at most two lines of about `max` letters. */
function lines(name: string, max: number): string[] {
  if (name.length <= max) return [name];
  const words = name.split(" ");
  let first = "";
  for (const w of words) {
    if (!first || `${first} ${w}`.length <= max) first = first ? `${first} ${w}` : w;
    else break;
  }
  const rest = name.slice(first.length).trim();
  return [first, rest.length > max ? `${rest.slice(0, max - 1)}…` : rest].filter(Boolean);
}

export function GlobeWheel({ wedges, landed, chase }: { wedges: Country[]; landed: number | null; chase: boolean }) {
  const n = wedges.length;
  const a = n ? 360 / n : 360;
  const path = (start: number) => {
    if (n === 1) return `M0 ${-R}A${R} ${R} 0 1 1 0 ${R}A${R} ${R} 0 1 1 0 ${-R}Z`;
    const [x1, y1] = at(R, start);
    const [x2, y2] = at(R, start + a);
    return `M0 0L${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 ${a > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}Z`;
  };
  const font = n <= 8 ? 19 : 16;
  const max = n <= 8 ? 12 : 11;

  return (
    <svg viewBox="-250 -250 500 500" className="size-full" role="img"
      aria-label={n ? `Globe wheel with ${n} countries: ${wedges.map((w) => w.name).join(", ")}` : "Empty wheel"}>
      <defs>
        <radialGradient id="rim-gold" cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#FFE58A" />
          <stop offset="60%" stopColor="#E8A814" />
          <stop offset="100%" stopColor="#9A6A00" />
        </radialGradient>
        <radialGradient id="hub" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#FFF6C9" />
          <stop offset="55%" stopColor="#F5B700" />
          <stop offset="100%" stopColor="#A36B00" />
        </radialGradient>
        <radialGradient id="shine" cx="35%" cy="25%" r="75%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.35" />
          <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Rim: dark edge, gold band, marquee bulbs */}
      <circle r={246} fill="#3B0A1E" />
      <circle r={238} fill="url(#rim-gold)" stroke="#7A4A00" strokeWidth={3} />
      {Array.from({ length: BULBS }, (_, i) => {
        const [x, y] = at(224, (i * 360) / BULBS + 360 / BULBS / 2);
        return (
          <g key={i} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
            <circle r={9.5} fill="#5A3A00" />
            <circle
              r={7}
              className={chase ? "bulb bulb-chase" : `bulb ${i % 2 ? "bulb-a" : "bulb-b"}`}
              style={chase ? { animationDelay: `${(i * 1000) / BULBS}ms` } : undefined}
            />
          </g>
        );
      })}

      {/* Wedges */}
      <circle r={R + 4} fill="#2B0A3D" />
      {n === 0 && <circle r={R} fill="#2B0A3D" />}
      {wedges.map((c, i) => {
        const start = i * a;
        const mid = start + a / 2;
        // Colours go round in order; the last wedge is never the same colour as the first (or its neighbour).
        const colour = i === n - 1 && n > 1 && n % WEDGE_COLOURS.length === 1 ? WEDGE_COLOURS[2] : WEDGE_COLOURS[i % WEDGE_COLOURS.length];
        const flip = mid > 180;
        const words = lines(c.name, max);
        const ink = TEXT_ON(colour);
        // Shrink long names so they stop before the star in the middle (about 88 units of room).
        const size = Math.min(words.length > 1 ? font - 2 : font, 88 / (Math.max(...words.map((w) => w.length)) * 0.72));
        return (
          <g key={`${c.code}-${i}`}>
            <path d={path(start)} fill={colour} stroke="#FFE08A" strokeWidth={n === 1 ? 0 : 3} strokeLinejoin="round" />
            {landed === i && <path d={path(start)} fill="#FFFFFF" className="wedge-flash" />}
            {/* Reads from the rim towards the middle, upright on both halves */}
            <g transform={`rotate(${flip ? mid + 90 : mid - 90})`}>
              <text x={flip ? -(R - 22) : R - 22} textAnchor={flip ? "start" : "end"} dominantBaseline="central" fontSize={font + 6}>
                {flagOf(c.code)}
              </text>
              <text
                x={flip ? -(R - 54) : R - 54}
                textAnchor={flip ? "start" : "end"}
                dominantBaseline="central"
                fill={ink}
                stroke={ink === "#FFFFFF" ? "#1A0526" : "none"}
                strokeWidth={3}
                strokeLinejoin="round"
                paintOrder="stroke"
                fontSize={size.toFixed(1)}
                fontWeight={800}
                letterSpacing={0.5}
                style={{ textTransform: "uppercase" }}
              >
                {words.map((w, k) => (
                  <tspan key={k} x={flip ? -(R - 54) : R - 54} y={(k - (words.length - 1) / 2) * size * 1.1}>
                    {w}
                  </tspan>
                ))}
              </text>
            </g>
          </g>
        );
      })}
      <circle r={R} fill="url(#shine)" pointerEvents="none" />

      {/* Pegs between wedges */}
      {n > 1 &&
        wedges.map((_, i) => {
          const [x, y] = at(R - 6, i * a);
          return <circle key={i} cx={x} cy={y} r={5.5} fill="#FFFFFF" stroke="#6B6B6B" strokeWidth={2} />;
        })}

      {/* Star hub */}
      <circle r={50} fill="url(#hub)" stroke="#7A4A00" strokeWidth={4} />
      <path
        d={Array.from({ length: 10 }, (_, k) => {
          const [x, y] = at(k % 2 ? 15 : 34, k * 36);
          return `${k ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
        }).join("") + "Z"}
        fill="#D62839"
        stroke="#FFF6C9"
        strokeWidth={3}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The flapper at the top: a gold paddle on a pivot that kicks each time a peg passes. */
export const Flapper = forwardRef<SVGGElement, object>(function Flapper(_, ref) {
  return (
    <svg aria-hidden viewBox="-40 -10 80 90" className="pointer-events-none absolute top-[-2%] left-1/2 w-[16%] -translate-x-1/2 drop-shadow-lg">
      <g ref={ref} style={{ transformOrigin: "0px 6px", transformBox: "view-box" }}>
        <path d="M-15 4 L15 4 L5 66 Q0 76 -5 66 Z" fill="#D62839" stroke="#FFE08A" strokeWidth={4} strokeLinejoin="round" />
        <path d="M-6 10 L6 10 L2 50 L-2 50 Z" fill="#FFFFFF" opacity={0.35} />
      </g>
      <circle cy={6} r={10} fill="url(#flap-hub)" stroke="#7A4A00" strokeWidth={3} />
      <defs>
        <radialGradient id="flap-hub" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#FFF6C9" />
          <stop offset="100%" stopColor="#C98A00" />
        </radialGradient>
      </defs>
    </svg>
  );
});
