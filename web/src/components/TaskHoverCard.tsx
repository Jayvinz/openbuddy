import { Clock3, Folder } from 'lucide-react';
import type { HoverCardModel } from '../task-hover-card';

/**
 * The card itself (docs §3.13). Shape follows WorkBuddy's `task-hover-card`:
 * a title line plus icon+text rows, no buttons.
 *
 * Width and placement are fixed by the caller (272px, anchored to the row), matching
 * `width: 272` / `placement: 'bottom-start'` in the source. The card is `pointer-events: none`
 * so it can never eat a click meant for the row underneath it.
 */
export function TaskHoverCard({ model }: { model: HoverCardModel }) {
  if (model.rows.length === 0) return null;
  return (
    <div className="task-hover-card" data-testid="task-hover-card" role="tooltip">
      <div className="task-hover-title" title={model.title}>
        {model.title}
      </div>
      <div className="task-hover-rows">
        {model.rows.map((row) => (
          <div key={`${row.kind}-${row.text}`} className="task-hover-row">
            <span className="task-hover-row-icon" aria-hidden="true">
              {row.kind === 'time' ? <Clock3 size={13} /> : <Folder size={13} />}
            </span>
            <span className="task-hover-row-text">{row.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
