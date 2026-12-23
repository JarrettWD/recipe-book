/** A list with page numbers: the book's Contents. */
export function ContentsIcon({ className = "size-6" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6h11M4 12h11M4 18h11M19 6h1M19 12h1M19 18h1" />
    </svg>
  );
}
