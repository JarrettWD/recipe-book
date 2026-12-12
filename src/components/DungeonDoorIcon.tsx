/** A little arched dungeon door with bars and a ring handle. Never catches taps (the page-flip book needs that). */
export function DungeonDoorIcon({ className = "size-5" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`pointer-events-none shrink-0 ${className}`}
    >
      <path d="M5 21V10a7 7 0 0 1 14 0v11Z" />
      <path d="M3 21h18" />
      <path d="M9.5 5.6V21M14.5 5.6V21" />
      <path d="M5 12h14" />
      <circle cx="16.8" cy="16" r="1" fill="currentColor" />
    </svg>
  );
}
