import { MAPLE_LEAF } from "../spin/mapleLeaf";
import type { MooseMode } from "../spin/Moose";

/*
 * Chef Moose as the game-show host: same moose as the dinner wheel, in a sparkly purple sequin jacket
 * with gold lapels and a bow tie, holding a microphone. "dance" while the fanfare plays, "pose" to cheer.
 */

const SMALL_ANTLER = "M126 64 C110 60 96 50 90 36 L82 42 L84 28 L74 34 L72 22 L64 32 C62 46 74 66 122 74 Z";
const SEQUINS = [
  [120, 150], [132, 172], [122, 196], [136, 214], [178, 150], [168, 172], [180, 196], [164, 214], [116, 176], [184, 176],
  [128, 160], [174, 160], [126, 206], [174, 206],
];

export function GameShowMoose({ mode, className }: { mode: MooseMode; className?: string }) {
  const posed = mode === "pose";
  return (
    <svg aria-hidden viewBox="0 0 300 270" className={`pointer-events-none overflow-visible ${className ?? ""}`}>
      {posed && (
        <g className="moose-stars" fill="#FFD23F" stroke="#FFB703" strokeWidth="1.5" strokeLinejoin="round">
          {[[40, 40, 1], [262, 54, 0.85], [30, 150, 0.7], [274, 166, 0.9], [150, -6, 0.7]].map(([x, y, s], i) => (
            <path key={i} transform={`translate(${x} ${y}) scale(${s})`} d="M0 -14 L4 -4 L14 -3 L6 4 L9 14 L0 8 L-9 14 L-6 4 L-14 -3 L-4 -4 Z" />
          ))}
        </g>
      )}
      <g className={mode === "dance" ? "moose-dance" : posed ? "moose-pose" : undefined}>
        {/* Left arm in a sequin sleeve, waving */}
        <g className={`moose-arm-l ${posed ? "moose-up" : ""}`}>
          <path d="M96 128 C78 110 66 92 70 70" fill="none" stroke="#6A1FB0" strokeWidth="16" strokeLinecap="round" />
          <circle cx="70" cy="66" r="9" fill="#9A6234" />
        </g>
        {/* Right arm with the microphone */}
        <g className={mode === "dance" ? "moose-wave" : `moose-arm-r ${posed ? "moose-up" : ""}`}>
          <path d="M204 128 C222 110 236 96 240 74" fill="none" stroke="#6A1FB0" strokeWidth="16" strokeLinecap="round" />
          <circle cx="240" cy="72" r="9" fill="#9A6234" />
          <path d="M240 70 L246 44" stroke="#2B2B2B" strokeWidth="7" strokeLinecap="round" />
          <circle cx="247" cy="36" r="11" fill="#C9C9C9" stroke="#6B6B6B" strokeWidth="2" />
          <path d="M240 32 h14 M240 38 h14" stroke="#8B8B8B" strokeWidth="1.5" />
        </g>
        <path d="M150 230 L126 262 M150 230 L176 262" stroke="#2B0A3D" strokeWidth="14" strokeLinecap="round" />
        {/* Jacket, shirt, lapels, bow tie */}
        <rect x="104" y="128" width="92" height="104" rx="38" fill="#6A1FB0" />
        <path d="M134 130 L150 186 L166 130 Z" fill="#FFFFFF" />
        <path d="M128 130 L150 196 L140 132 Z" fill="#F5B700" stroke="#B37F00" strokeWidth="1.5" />
        <path d="M172 130 L150 196 L160 132 Z" fill="#F5B700" stroke="#B37F00" strokeWidth="1.5" />
        <path d="M138 134 L150 140 L138 146 Z M162 134 L150 140 L162 146 Z" fill="#D62839" />
        <circle cx="150" cy="140" r="3.5" fill="#A01B2A" />
        <circle cx="150" cy="204" r="3.5" fill="#F5B700" />
        <circle cx="150" cy="218" r="3.5" fill="#F5B700" />
        <g className="sequins">
          {SEQUINS.map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r={i % 3 ? 2.2 : 3} fill={i % 2 ? "#FFE08A" : "#F3E8FF"} style={{ animationDelay: `${(i * 137) % 900}ms` }} />
          ))}
        </g>
        {/* A maple leaf pin on his lapel (white behind it, so the red shows up on the purple and gold) */}
        <g transform="translate(168 160)">
          <circle r="9" fill="#FFFFFF" stroke="#B37F00" strokeWidth="1.5" />
          <path transform="scale(0.66)" d={MAPLE_LEAF} fill="#D52B1E" />
        </g>
        {/* Head (no chef's hat tonight: he's the host) */}
        <path d={SMALL_ANTLER} fill="#D9A86C" stroke="#8B5A2B" strokeWidth="2" />
        <path transform="translate(300 0) scale(-1 1)" d={SMALL_ANTLER} fill="#D9A86C" stroke="#8B5A2B" strokeWidth="2" />
        <ellipse cx="150" cy="88" rx="34" ry="38" fill="#9A6234" />
        <ellipse cx="150" cy="113" rx="27" ry="19" fill="#C98D5E" />
        <ellipse cx="143" cy="112" rx="3" ry="2.2" fill="#4A2A12" />
        <ellipse cx="157" cy="112" rx="3" ry="2.2" fill="#4A2A12" />
        <path d="M136 120 Q150 134 164 120" fill="#4A2A12" />
        <path d="M142 124 Q150 130 158 124" fill="#FF8CC6" />
        <path d="M131 82 Q137 76 143 82" fill="none" stroke="#1B1B1B" strokeWidth="3" strokeLinecap="round" />
        <path d="M157 82 Q163 76 169 82" fill="none" stroke="#1B1B1B" strokeWidth="3" strokeLinecap="round" />
        <circle cx="128" cy="98" r="5" fill="#FF8CC6" opacity="0.7" />
        <circle cx="172" cy="98" r="5" fill="#FF8CC6" opacity="0.7" />
        {/* A little gold top hat */}
        <rect x="126" y="44" width="48" height="8" rx="3" fill="#1A0526" />
        <rect x="134" y="16" width="32" height="30" rx="3" fill="#1A0526" />
        <rect x="134" y="36" width="32" height="6" fill="#F5B700" />
      </g>
    </svg>
  );
}
