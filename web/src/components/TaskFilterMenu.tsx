import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import type { TaskFilterState, DateFilter, StatusFilter } from '../sidebar-filter';
import { DATE_OPTIONS, STATUS_OPTIONS, hasFilter, toggleDate, toggleStatus } from '../sidebar-filter';

/**
 * Status + date filter popover (docs §3.10), anchored to the sidebar's funnel button.
 *
 * Both groups are **single-select with a deselect escape**: clicking the active value clears it,
 * and each group has an explicit 「全部…」 row. This mirrors WorkBuddy's `handleStatusSelect` /
 * `handleDateSelect` — the underlying `sessionStatus` is an array there, but the handler replaces
 * it (`[i]`) rather than accumulating, so the UI is single-select in practice.
 */
export function TaskFilterMenu({
  filter,
  onChange,
  onClose,
}: {
  filter: TaskFilterState;
  onChange: (next: TaskFilterState) => void;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const statusSelected = (value: StatusFilter | null) => filter.status === value;
  const dateSelected = (value: DateFilter | null) => filter.date === value;

  return (
    <div className="task-filter-menu" role="menu" aria-label="任务筛选" ref={boxRef}>
      <div className="task-filter-menu__section">
        <div className="task-filter-menu__section-title">筛选状态</div>
        <div className="task-filter-menu__options">
          {STATUS_OPTIONS.map((option) => {
            const selected = statusSelected(option.value);
            return (
              <button
                key={option.value ?? '__all_status'}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`task-filter-menu__option ${selected ? 'is-selected' : ''}`}
                onClick={() => onChange(toggleStatus(filter, option.value))}
              >
                <span className="task-filter-menu__option-label">{option.label}</span>
                {selected ? (
                  <span className="task-filter-menu__option-check" aria-hidden="true">
                    <Check size={14} strokeWidth={2.6} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="task-filter-menu__divider" />

      <div className="task-filter-menu__section">
        <div className="task-filter-menu__section-title">筛选时间</div>
        <div className="task-filter-menu__options">
          {DATE_OPTIONS.map((option) => {
            const selected = dateSelected(option.value);
            return (
              <button
                key={option.value ?? '__all_date'}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`task-filter-menu__option ${selected ? 'is-selected' : ''}`}
                onClick={() => onChange(toggleDate(filter, option.value))}
              >
                <span className="task-filter-menu__option-label">{option.label}</span>
                {selected ? (
                  <span className="task-filter-menu__option-check" aria-hidden="true">
                    <Check size={14} strokeWidth={2.6} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="task-filter-menu__divider" />

      <button
        type="button"
        className={`task-filter-menu__reset ${hasFilter(filter) ? '' : 'is-disabled'}`}
        onClick={() => {
          if (!hasFilter(filter)) return;
          onChange({ status: null, date: null });
        }}
        disabled={!hasFilter(filter)}
      >
        重置筛选条件
      </button>
    </div>
  );
}
