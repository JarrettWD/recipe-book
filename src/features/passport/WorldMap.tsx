import { useEffect, useState } from "react";
import worldUrl from "./world.json?url";
import { COUNTRIES, countryByCode } from "./countries";

/*
 * A simple world map from Natural Earth's public-domain country outlines (world.json, loaded the first
 * time a map shows). Countries in `filled` are coloured in; `pin` drops a pin on one country.
 * Small countries without an outline show a dot when coloured in.
 */

type Shape = { c: string; d: string };
let shapes: Shape[] | null = null;
let loading: Promise<Shape[]> | null = null;
const loadShapes = () =>
  (loading ??= fetch(worldUrl)
    .then((r) => r.json() as Promise<Shape[]>)
    .then((s) => (shapes = s))
    .catch(() => {
      loading = null;
      return [];
    }));

const SEA = "#D7EDF5";
const LAND = "#F3EAD7";

export function WorldMap({ filled = [], colour = "#E0218A", pin, label, zoom = false, className = "" }: {
  filled?: string[];
  colour?: string;
  pin?: string | null;
  /** What the map shows, for screen readers */
  label: string;
  /** Closer in around the pin */
  zoom?: boolean;
  className?: string;
}) {
  const [world, setWorld] = useState(shapes);
  useEffect(() => {
    if (!world) void loadShapes().then(setWorld);
  }, [world]);

  const on = new Set(filled);
  const p = countryByCode(pin);
  // Whole world: 360 x 144. Zoomed: a 180 x 72 window around the pin, kept on the map.
  const [w, h] = zoom && p ? [180, 72] : [360, 144];
  const x = p && zoom ? Math.min(Math.max(p.x - w / 2, 0), 360 - w) : 0;
  const y = p && zoom ? Math.min(Math.max(p.y - h / 2, 0), 144 - h) : 0;
  const s = w / 360; // pin and dot size follow the zoom

  return (
    <svg viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={label} className={`block w-full rounded-2xl ${className}`} style={{ background: SEA }}>
      {world?.map((c) => (
        <path key={c.c} d={c.d} fill={on.has(c.c) ? colour : p?.code === c.c ? "#FFE08A" : LAND} stroke="#B8A47F" strokeWidth={0.25 * s} strokeLinejoin="round" />
      ))}
      {COUNTRIES.filter((c) => !c.onMap && on.has(c.code)).map((c) => (
        <circle key={c.code} cx={c.x} cy={c.y} r={1.8 * s} fill={colour} stroke="#fff" strokeWidth={0.5 * s} />
      ))}
      {p && (
        <g transform={`translate(${p.x} ${p.y}) scale(${s})`}>
          <circle r={5} fill="#E0218A" className="map-pulse" />
          <path d="M0 0C-1.6-3-5-5.6-5-9.2a5 5 0 0 1 10 0C5-5.6 1.6-3 0 0Z" fill="#E0218A" stroke="#fff" strokeWidth={0.9} />
          <circle cy={-9.2} r={1.9} fill="#fff" />
        </g>
      )}
    </svg>
  );
}
