import { forwardRef } from "react";

/*
 * Chef Moose, from the girls' mockup ("What's for dinner? wheel"). Drawn as inline SVG so nothing
 * extra is downloaded. Both drawings ignore taps.
 */

const ANTLER = "M206 64 C186 60 168 48 160 32 L150 38 L152 22 L140 30 L138 16 L128 28 C124 44 140 66 200 76 Z";

/** His head in a chef's hat, with the red pointer under his chin. It sits on top of the wheel. */
export const MoosePointer = forwardRef<SVGSVGElement, { className?: string; style?: React.CSSProperties }>(
  function MoosePointer({ className, style }, ref) {
    return (
      <svg ref={ref} aria-hidden viewBox="120 0 240 160" className={`pointer-events-none ${className ?? ""}`} style={style}>
        <path d={ANTLER} fill="#D9A86C" stroke="#8B5A2B" strokeWidth="2" />
        <path transform="translate(480 0) scale(-1 1)" d={ANTLER} fill="#D9A86C" stroke="#8B5A2B" strokeWidth="2" />
        <ellipse cx="240" cy="86" rx="38" ry="42" fill="#9A6234" />
        <ellipse cx="240" cy="114" rx="30" ry="21" fill="#C98D5E" />
        <ellipse cx="232" cy="113" rx="3.5" ry="2.5" fill="#4A2A12" />
        <ellipse cx="248" cy="113" rx="3.5" ry="2.5" fill="#4A2A12" />
        <path d="M228 123 Q240 131 252 123" fill="none" stroke="#4A2A12" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="226" cy="80" r="7" fill="#FFFFFF" />
        <circle cx="254" cy="80" r="7" fill="#FFFFFF" />
        <circle cx="227" cy="81" r="3.5" fill="#1B1B1B" />
        <circle cx="255" cy="81" r="3.5" fill="#1B1B1B" />
        <circle cx="216" cy="98" r="5" fill="#FF8CC6" opacity="0.7" />
        <circle cx="264" cy="98" r="5" fill="#FF8CC6" opacity="0.7" />
        <circle cx="220" cy="26" r="16" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <circle cx="240" cy="18" r="19" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <circle cx="260" cy="26" r="16" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <rect x="212" y="32" width="56" height="18" rx="4" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <path d="M229 132 L251 132 L240 156 Z" fill="#E63946" stroke="#FFFFFF" strokeWidth="3" strokeLinejoin="round" />
      </svg>
    );
  },
);

/** The Canadian maple leaf on his apron, drawn around 0,0 */
const MAPLE_LEAF = "M0.0 -11.0 L2.1 -7.2 L4.1 -8.1 L3.0 -2.4 L5.9 -5.5 L6.6 -3.9 L9.9 -4.5 L8.8 -1.2 L10.6 -0.3 L5.5 4.0 L6.2 5.9 L0.7 5.2 L0.7 11.0 L-0.7 11.0 L-0.7 5.2 L-6.2 5.9 L-5.5 4.0 L-10.6 -0.3 L-8.8 -1.2 L-9.9 -4.5 L-6.6 -3.9 L-5.9 -5.5 L-3.0 -2.4 L-4.1 -8.1 L-2.1 -7.2 Z";

const SMALL_ANTLER = "M126 64 C110 60 96 50 90 36 L82 42 L84 28 L74 34 L72 22 L64 32 C62 46 74 66 122 74 Z";

export type MooseMode = "still" | "dance" | "pose" | "hello";

/** The whole moose in an apron: still, dancing and waving a spoon, striking a pose with both arms up, or
 *  waving hello with one paw up (the welcome screen; drawn closer in). */
export function DancingMoose({ mode, className }: { mode: MooseMode; className?: string }) {
  const posed = mode === "pose";
  const hello = mode === "hello";
  return (
    <svg aria-hidden viewBox={hello ? "56 8 226 260" : "0 0 300 270"} className={`pointer-events-none overflow-visible ${className ?? ""}`} data-moose={mode}>
      {posed && (
        <g className="moose-stars" fill="#FFD23F" stroke="#FFB703" strokeWidth="1.5" strokeLinejoin="round">
          {[[48, 40, 1], [258, 60, 0.8], [36, 150, 0.7], [270, 170, 0.9]].map(([x, y, s], i) => (
            <path key={i} transform={`translate(${x} ${y}) scale(${s})`} d="M0 -14 L4 -4 L14 -3 L6 4 L9 14 L0 8 L-9 14 L-6 4 L-14 -3 L-4 -4 Z" />
          ))}
        </g>
      )}
      <g className={mode === "dance" ? "moose-dance" : posed ? "moose-pose" : undefined}>
        {hello ? (
          <>
            {/* The other arm rests on his hip */}
            <path d="M108 146 C84 156 78 180 106 190" fill="none" stroke="#9A6234" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
            <g className="moose-hello">
              <path d="M196 138 C220 134 246 120 254 96" fill="none" stroke="#9A6234" strokeWidth="14" strokeLinecap="round" />
              <circle cx="257" cy="82" r="15" fill="#9A6234" />
              <circle cx="246" cy="69" r="5" fill="#9A6234" /><circle cx="258" cy="65" r="5" fill="#9A6234" /><circle cx="269" cy="70" r="5" fill="#9A6234" />
              <ellipse cx="257" cy="84" rx="7.5" ry="6.5" fill="#C98D5E" />
            </g>
          </>
        ) : (<>
        <g className={`moose-arm-l ${posed ? "moose-up" : ""}`}>
          <path d="M96 128 C78 110 66 92 70 70" fill="none" stroke="#9A6234" strokeWidth="14" strokeLinecap="round" />
        </g>
        <g className={mode === "dance" ? "moose-wave" : `moose-arm-r ${posed ? "moose-up" : ""}`}>
          <path d="M204 128 C222 110 236 96 240 74" fill="none" stroke="#9A6234" strokeWidth="14" strokeLinecap="round" />
          <path d="M240 74 L246 40" stroke="#8B8B8B" strokeWidth="6" strokeLinecap="round" />
          <ellipse cx="247" cy="34" rx="9" ry="12" fill="#B0B0B0" />
        </g>
        </>)}
        <path d="M150 230 L126 262 M150 230 L176 262" stroke="#9A6234" strokeWidth="14" strokeLinecap="round" />
        <rect x="104" y="128" width="92" height="104" rx="38" fill="#9A6234" />
        <path d="M116 140 H184 V214 C184 226 174 234 162 234 H138 C126 234 116 226 116 214 Z" fill="#FFFFFF" />
        <path d="M136 140 V130 M164 140 V130" stroke="#FFFFFF" strokeWidth="5" />
        <path transform="translate(150 186)" d={MAPLE_LEAF} fill="#D52B1E" />
        <path d={SMALL_ANTLER} fill="#D9A86C" stroke="#8B5A2B" strokeWidth="2" />
        <path transform="translate(300 0) scale(-1 1)" d={SMALL_ANTLER} fill="#D9A86C" stroke="#8B5A2B" strokeWidth="2" />
        <ellipse cx="150" cy="88" rx="34" ry="38" fill="#9A6234" />
        <ellipse cx="150" cy="113" rx="27" ry="19" fill="#C98D5E" />
        <ellipse cx="143" cy="112" rx="3" ry="2.2" fill="#4A2A12" />
        <ellipse cx="157" cy="112" rx="3" ry="2.2" fill="#4A2A12" />
        <path d="M138 121 Q150 131 162 121" fill="#4A2A12" />
        <path d="M131 82 Q137 76 143 82" fill="none" stroke="#1B1B1B" strokeWidth="3" strokeLinecap="round" />
        <path d="M157 82 Q163 76 169 82" fill="none" stroke="#1B1B1B" strokeWidth="3" strokeLinecap="round" />
        <circle cx="128" cy="98" r="5" fill="#FF8CC6" opacity="0.7" />
        <circle cx="172" cy="98" r="5" fill="#FF8CC6" opacity="0.7" />
        <circle cx="132" cy="38" r="14" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <circle cx="150" cy="30" r="17" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <circle cx="168" cy="38" r="14" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
        <rect x="124" y="44" width="52" height="16" rx="4" fill="#FFFFFF" stroke="#E6E6E6" strokeWidth="2" />
      </g>
      {!hello && <path d="M52 96 q6 -8 12 0 M248 112 q6 -8 12 0" fill="none" stroke="#FF4FA3" strokeWidth="3" strokeLinecap="round" />}
    </svg>
  );
}
