/** A framed picture (mountains and sun), for "Choose from gallery". Never catches taps (page-flip needs that). */
export function GalleryIcon({ className = "size-5" }: { className?: string }) {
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
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.6" />
      <path d="m3.5 17.5 5-5 3.5 3.5 2.5-2.5 6 6" />
    </svg>
  );
}
