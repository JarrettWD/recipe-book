/** A little prize wheel with a pointer. Never catches taps (the page-flip book needs that). */
export function WheelIcon({ className = "size-5" }: { className?: string }) {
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
      <circle cx="12" cy="13" r="8.5" />
      <path d="M12 4.5v17M3.5 13h17M6 7l12 12M18 7 6 19" opacity="0.55" />
      <circle cx="12" cy="13" r="2" fill="currentColor" />
      <path d="M10 1.8h4L12 5Z" fill="currentColor" />
    </svg>
  );
}
