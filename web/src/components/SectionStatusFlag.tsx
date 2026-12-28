import { CircleAlert, Loader2 } from 'lucide-react';
import { FLAG_TOOLTIPS, PENDING_FLAG_LABEL } from '../sidebar-flags';
import type { FlagKind } from '../sidebar-flags';

/**
 * The flag drawn on a collapsed group header (docs §3.12).
 *
 * A faithful port of WorkBuddy's `SectionStatusFlagInner`:
 *
 * - one `span[role="button"]` carrying `data-flag`, so styling and tests key off the state rather
 *   than a class name that would drift;
 * - `failed` is a filled 16px triangle, `working` is a spinner, `unread` is a bare dot, `pending`
 *   is the text 「待确认」 plus a dot;
 * - **no count badge.** WorkBuddy never shows how many tasks raised the flag — the flag answers
 *   "does this group need me", and a number invites a mental tally that the collapsed list cannot
 *   support.
 *
 * Only rendered while the group is collapsed; the expanded case is filtered out upstream by
 * `resolveSectionFlagDisplay`.
 */
export function SectionStatusFlag({
  flag,
  onLocate,
}: {
  flag: FlagKind;
  onLocate: () => void;
}) {
  const label = FLAG_TOOLTIPS[flag];
  const activate = (event: { stopPropagation: () => void }) => {
    // The header toggles collapse; the flag must not do both expand and collapse.
    event.stopPropagation();
    onLocate();
  };

  return (
    <span
      className="section-flag"
      data-flag={flag}
      role="button"
      tabIndex={0}
      title={label}
      aria-label={label}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate(event);
        }
      }}
    >
      {flag === 'failed' ? <CircleAlert size={16} strokeWidth={2.2} fill="currentColor" /> : null}
      {flag === 'working' ? <Loader2 size={14} className="section-flag-spinner" /> : null}
      {flag === 'unread' ? <span className="section-flag-dot" /> : null}
      {flag === 'pending' ? (
        <>
          {PENDING_FLAG_LABEL}
          <span className="section-flag-tag-dot" />
        </>
      ) : null}
    </span>
  );
}
