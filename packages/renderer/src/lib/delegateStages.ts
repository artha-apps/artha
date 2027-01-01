/**
 * Stage state for the Delegate progress timeline — pure, so it can be tested
 * without a DOM.
 */
import type { DelegateStatus } from '../services/delegateService';

/** The rows of the timeline, in order. The other statuses have no row of their own. */
export const STAGE_KEYS = [
  'understanding',
  'retrieving_context',
  'planning',
  'executing',
  'reviewing',
  'completed',
] as const satisfies readonly DelegateStatus[];

export type StageKey = (typeof STAGE_KEYS)[number];

export type StageState = 'done' | 'active' | 'paused' | 'pending' | 'review' | 'failed';

/**
 * One state per entry of STAGE_KEYS.
 *
 * @param failedStage the status the task was in when it failed, read only when
 *   `status` is `failed`. Null when unknown, and then no stage is claimed done.
 */
export function stageStates(status: DelegateStatus, failedStage: DelegateStatus | null = null): StageState[] {
  // The run finished but was NOT machine-verified: the last stage is amber
  // 'review', never a green "Completed".
  if (status === 'needs_review') {
    return STAGE_KEYS.map((key) => (key === 'completed' ? 'review' : 'done'));
  }
  if (status === 'completed') return STAGE_KEYS.map(() => 'done');

  // `awaiting_confirmation` rests on `planning`: paused before running.
  const current = status === 'failed' ? failedStage
    : status === 'awaiting_confirmation' ? 'planning'
    : status;
  const activeIdx = STAGE_KEYS.findIndex((key) => key === current);
  const marker: StageState = status === 'failed' ? 'failed'
    : status === 'awaiting_confirmation' ? 'paused'
    : 'active';

  return STAGE_KEYS.map((_, i) => {
    if (i < activeIdx) return 'done';
    return i === activeIdx ? marker : 'pending';
  });
}
