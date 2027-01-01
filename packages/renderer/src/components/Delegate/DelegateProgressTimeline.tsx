/**
 * DelegateProgressTimeline — the vertical stage tracker for a delegated task.
 *
 * Renders the six user-facing stages of the Delegate flow (understand → gather
 * context → plan → run → review → complete) and derives each stage's state
 * (done / active / paused / failed / pending) from the current `DelegateStatus`.
 * The `awaiting_confirmation` status is shown as a "paused" marker on the
 * planning stage so it's obvious Artha is waiting on the user, not stalled. A
 * failed task keeps its finished stages and marks the one it failed on.
 */
import { Loader2, Check, Pause, Brain, Database, ListChecks, Cog, SearchCheck, Flag, X } from 'lucide-react';
import type { DelegateStatus } from '../../services/delegateService';
import { tabTheme } from '../../lib/tabTheme';
import { STAGE_KEYS, stageStates, type StageKey } from '../../lib/delegateStages';

/** How each row reads. Order and state come from lib/delegateStages. */
const STAGES: Record<StageKey, { label: string; icon: typeof Brain }> = {
  understanding:      { label: 'Understanding request',      icon: Brain },
  retrieving_context: { label: 'Gathering context',          icon: Database },
  planning:           { label: 'Planning execution',         icon: ListChecks },
  executing:          { label: 'Running agents & workflows', icon: Cog },
  reviewing:          { label: 'Reviewing output',           icon: SearchCheck },
  completed:          { label: 'Completed',                  icon: Flag },
};

interface Props {
  status: DelegateStatus;
  /** The stage that was running when the task failed; null if unknown. */
  failedStage: DelegateStatus | null;
}

export default function DelegateProgressTimeline({ status, failedStage }: Props) {
  const theme = tabTheme('delegate');
  const states = stageStates(status, failedStage);

  return (
    <div className="rounded-xl border border-artha-border bg-artha-surface p-4">
      <h2 className="text-[10px] uppercase tracking-wider text-artha-subtle font-semibold mb-4">
        Progress
      </h2>
      <ol className="space-y-0.5">
        {STAGE_KEYS.map((key, i) => {
          const state = states[i];
          const stage = STAGES[key];
          const Icon = stage.icon;
          const isLast = i === STAGE_KEYS.length - 1;
          return (
            <li key={key} className="flex gap-3">
              {/* Marker + connector rail */}
              <div className="flex flex-col items-center">
                <div
                  className={`flex items-center justify-center w-7 h-7 rounded-full border transition-colors ${
                    state === 'failed' ? 'border-artha-danger bg-artha-danger/10' : ''
                  }`}
                  style={
                    state === 'done'
                      ? { backgroundColor: theme.accent, borderColor: theme.accent }
                      : state === 'active' || state === 'paused'
                        ? { borderColor: theme.accent, backgroundColor: theme.soft }
                        : undefined
                  }
                >
                  {state === 'done' ? (
                    <Check size={14} className="text-white" />
                  ) : state === 'active' ? (
                    <Loader2 size={13} className="animate-spin" style={{ color: theme.accent }} />
                  ) : state === 'paused' ? (
                    <Pause size={12} style={{ color: theme.accent }} />
                  ) : state === 'failed' ? (
                    <X size={14} className="text-artha-danger" />
                  ) : state === 'review' ? (
                    <Icon size={13} className="text-artha-warn" />
                  ) : (
                    <Icon size={13} className="text-artha-subtle" />
                  )}
                </div>
                {!isLast && (
                  <div
                    className="w-px flex-1 my-1 min-h-[14px]"
                    style={{ backgroundColor: state === 'done' ? theme.accent : 'rgb(var(--artha-border))' }}
                  />
                )}
              </div>

              {/* Label — the final stage reads "Ready for review" (not
                  "Completed") when the run finished without verification. */}
              <div className={`pb-3 ${isLast ? '' : 'pt-0.5'}`}>
                <span
                  className={`text-sm ${
                    state === 'pending' ? 'text-artha-subtle'
                      : state === 'review' ? 'text-artha-warn font-medium'
                      : state === 'failed' ? 'text-artha-danger font-medium'
                      : 'text-artha-text'
                  } ${state === 'active' ? 'font-medium' : ''}`}
                >
                  {state === 'review' && isLast ? 'Ready for your review' : stage.label}
                </span>
                {state === 'paused' && (
                  <span className="ml-2 text-[11px] text-artha-muted">awaiting your approval</span>
                )}
                {state === 'failed' && (
                  <span className="ml-2 text-[11px] text-artha-danger">failed here</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
