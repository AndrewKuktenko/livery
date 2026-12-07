/**
 * Livery's mark: three bands on a dark tile, the same in both modes and the same as the site's
 * (.claude/design-sync.md, "The mark").
 */
export function LiveryMark() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-5 shrink-0">
      <rect width="20" height="20" rx="5" fill="#1c2330" />
      <path d="M3 15 L9 5 h3 L6 15 Z" fill="#5b7fe8" />
      <path d="M8 15 L14 5 h2 L10 15 Z" fill="#2bb3c4" />
      <path d="M12 15 L17 6.7 V10 L15 15 Z" fill="#c176d6" />
    </svg>
  );
}
