import { Modal } from './Modal';
import { MAX_SESSIONS_CONFIRM, MAX_SESSIONS_CONTENT, MAX_SESSIONS_TITLE } from '../max-sessions';

/**
 * Live-task ceiling dialog (docs §3.15), ported from
 * `session-max-sessions-dialog-Wjqy7oAW.js`:
 *
 * ```jsx
 * <Dialog visible title={t('conversation.maxSessions.dialog.title')}
 *         content={t('conversation.maxSessions.dialog.content')}
 *         confirmText={t('common.gotIt')} onConfirm={close} onClose={close} />
 * ```
 *
 * Two details that are easy to get wrong when hand-writing this:
 * - there is exactly **one** button (「知道了」). A cancel button would imply the creation was
 *   aborted and could be retried, but the server already refused — there is nothing to cancel.
 * - `onConfirm` and `onClose` are the same callback in the source, so Esc, the ✕ and the button
 *   all exit identically.
 *
 * The copy quotes no number, matching the original strings — the ceiling is not advertised.
 */
export function MaxSessionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={MAX_SESSIONS_TITLE}
      width={420}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          {MAX_SESSIONS_CONFIRM}
        </button>
      }
    >
      <p className="confirm-text">{MAX_SESSIONS_CONTENT}</p>
    </Modal>
  );
}
