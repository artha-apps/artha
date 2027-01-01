/**
 * Delegate store — Zustand. Owns the lifecycle of a single delegated task:
 * the goal, the generated plan, live step/stage status, and the final result.
 *
 * It talks only to `delegateEngine` (see services/delegateService.ts), so the
 * mock execution used in the MVP can be swapped for the real orchestrator
 * without touching this store or the components.
 *
 * "Save useful task context locally": the current task (goal + plan + result)
 * is persisted to localStorage so a reload restores what Artha was working on.
 * Transient states (understanding/executing/…) are coerced back to a safe
 * resting state on load so a task can never get stuck mid-run after a refresh.
 */
import { create } from 'zustand';
import {
  delegateEngine,
  pollRunToTerminal,
  type DelegateStatus,
  type DelegatePlan,
  type DelegatePlanStep,
  type DelegateResult,
} from '../services/delegateService';

interface DelegateState {
  status: DelegateStatus;
  /** The stage that was running when `status` became `failed`; null when no
   *  stage is known. Read only while failed. */
  failedStage: DelegateStatus | null;
  /** The goal the user handed over (kept across the plan/execute lifecycle). */
  goal: string;
  plan: DelegatePlan | null;
  result: DelegateResult | null;
  /** Set when the lifecycle ends in `failed`. */
  error: string | null;
  /** Task identity — previously discarded, which is why the UI could not stop
   *  a run, continue the task, or link to its evidence. */
  runId: string | null;
  sessionId: string | null;
  /** The task's conversation (user + agent), so the task view is a thread
   *  rather than a one-shot result panel. */
  thread: { sender_type: string; content: string; created_at: number }[];
  /** True while a stop request is in flight. */
  stopping: boolean;
  /** Past delegate tasks (newest first) so a finished task stays reachable.
   *  Each carries the EVIDENCE-DERIVED label, never a raw "completed". */
  tasks: {
    session_id: string; title: string; created_at: number; last_run_id: string | null;
    status: 'running' | 'completed' | 'needs_review' | 'failed'; label: string; isComplete: boolean;
  }[];

  // ── Actions ────────────────────────────────────────────────────────────────
  /** Hand a goal to Artha: understand → retrieve context → plan. Auto-executes
   *  when the plan is safe; pauses on `awaiting_confirmation` when it isn't. */
  submit: (goal: string) => Promise<void>;
  /** Approve a paused plan and run it. */
  confirm: () => Promise<void>;
  /** Reject a paused plan and return to the input. */
  cancel: () => void;
  /** Stop the RUNNING backend task (not just the local view). */
  stop: () => Promise<void>;
  /** Send a follow-up into the SAME task, keeping its context and history. */
  continueTask: (message: string) => Promise<void>;
  /** Reload the task's conversation thread. */
  loadThread: () => Promise<void>;
  /** Open an existing task by session id (multi-task support). */
  openTask: (sessionId: string, runId: string | null) => Promise<void>;
  /** Load the task history (drives the "Recent tasks" list). */
  loadTasks: () => Promise<void>;
  /** Accept (→ Completed) or reject (→ stays in review) a reviewed result. */
  decide: (decision: 'accepted' | 'rejected') => Promise<void>;
  /** Clear everything and start a fresh delegation. */
  reset: () => void;
}

const STORAGE_KEY = 'artha.delegate.current.v1';

/** The shape we persist — just enough to restore the canvas after a reload. */
interface PersistedTask {
  status: DelegateStatus;
  goal: string;
  plan: DelegatePlan | null;
  result: DelegateResult | null;
  /** Identity so a task can be reopened, continued or stopped after a
   *  restart — previously dropped, stranding any in-flight backend run. */
  runId?: string | null;
  sessionId?: string | null;
}

/** Stages that can be safely restored verbatim. Anything else (a task that was
 *  mid-flight when the window closed) resets to `idle` so it never hangs. */
// 'executing' is restorable now that identity survives: a task interrupted by
// a restart can be reopened and stopped instead of vanishing into an idle
// screen while its backend run keeps going with full tool access.
const RESTORABLE: DelegateStatus[] = ['completed', 'needs_review', 'awaiting_confirmation', 'failed', 'executing'];

/** On a FRESH app launch, only reopen a task that is still IN-FLIGHT (so it can
 *  be resumed or stopped). A terminal task (completed/failed) must NOT auto-open
 *  — otherwise every launch dumps the user back into the last run's result, or a
 *  scary "Something went wrong" error, instead of a clean New task screen. */
const RESTORABLE_ON_LOAD: DelegateStatus[] = ['awaiting_confirmation', 'executing'];

function loadPersisted(): PersistedTask | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedTask;
    // Terminal tasks are still SAVED (persist() keeps them) but never auto-opened
    // on launch — the user starts fresh and can revisit history deliberately.
    if (!RESTORABLE_ON_LOAD.includes(parsed.status)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persist(task: PersistedTask): void {
  if (typeof window === 'undefined') return;
  try {
    // Only persist resting states — transient ones aren't worth restoring.
    if (RESTORABLE.includes(task.status) || task.status === 'idle') {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(task));
    }
  } catch {
    /* quota / storage blocked — non-fatal */
  }
}

const restored = loadPersisted();

/** Which task owns the screen. Bumped whenever the user moves on (new goal,
 *  New task, cancel, follow-up, opening another task). Anything async checks it
 *  after waiting, so an abandoned run can't write to the screen or to storage.
 *  It only silences the view: the backend run is not stopped. */
let generation = 0;

/** A check that stays true until the screen moves on to something else. */
function watchTask(): () => boolean {
  const mine = generation;
  return () => mine === generation;
}

/** Take over the screen, making every earlier check false. */
function claimTask(): () => boolean {
  generation += 1;
  return watchTask();
}

export const useDelegateStore = create<DelegateState>((set, get) => ({
  status: restored?.status ?? 'idle',
  failedStage: null,
  goal: restored?.goal ?? '',
  plan: restored?.plan ?? null,
  result: restored?.result ?? null,
  error: null,
  runId: restored?.runId ?? null,
  sessionId: restored?.sessionId ?? null,
  thread: [],
  stopping: false,
  tasks: [],

  submit: async (goal) => {
    const trimmed = goal.trim();
    if (!trimmed) return;
    const isCurrent = claimTask();
    set({ goal: trimmed, plan: null, result: null, error: null, status: 'understanding' });

    let plan: DelegatePlan;
    try {
      plan = await delegateEngine.plan(trimmed, (s) => { if (isCurrent()) set({ status: s }); });
    } catch (err) {
      if (!isCurrent()) return;
      set({ status: 'failed', failedStage: get().status, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    // An abandoned goal's plan must not be shown, and above all not run.
    if (!isCurrent()) return;

    if (plan.requiresApproval) {
      // Pause for the confirmation step before any external/irreversible action.
      set({ plan, status: 'awaiting_confirmation' });
      persist({ status: 'awaiting_confirmation', goal: trimmed, plan, result: null, runId: get().runId, sessionId: get().sessionId });
      return;
    }

    // Safe goal (research / summarize / draft / analyze / plan) — run straight through.
    set({ plan });
    await runExecution(plan, set, get, isCurrent);
  },

  confirm: async () => {
    const { plan, status } = get();
    if (!plan || status !== 'awaiting_confirmation') return;
    await runExecution(plan, set, get, watchTask());
  },

  cancel: () => {
    claimTask();
    set({ status: 'idle', plan: null, result: null, error: null });
    persist({ status: 'idle', goal: '', plan: null, result: null, runId: null, sessionId: null });
  },

  reset: () => {
    claimTask();
    set({
      status: 'idle', failedStage: null, goal: '', plan: null, result: null, error: null,
      runId: null, sessionId: null, thread: [], stopping: false,
    });
    persist({ status: 'idle', goal: '', plan: null, result: null, runId: null, sessionId: null });
  },

  stop: async () => {
    const { runId } = get();
    if (!runId) return;
    const isCurrent = watchTask();
    set({ stopping: true });
    try {
      const res = await window.artha.delegate.cancel(runId);
      if (!res.ok && isCurrent()) set({ error: res.error ?? 'Could not stop the task.' });
    } catch (err) {
      if (isCurrent()) set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      if (isCurrent()) set({ stopping: false });
    }
  },

  continueTask: async (message) => {
    const trimmed = message.trim();
    const { sessionId } = get();
    if (!trimmed || !sessionId) return;
    // Challenge/revise from ANY terminal state. delegate:continue starts ONE
    // run in the SAME session on the follow-up message; we then POLL that run.
    // (Previously this called runExecution, which started a SECOND run via
    // delegate.start — in a new session, on the original goal — and tracked the
    // wrong one. That's why follow-ups didn't work.)
    const isCurrent = claimTask();
    set({ error: null, status: 'executing', result: null, stopping: false });
    // Until the backend starts the follow-up run, no stage of it has happened.
    let started = false;
    try {
      const res = await window.artha.delegate.continue(sessionId, trimmed);
      if (!isCurrent()) return;
      if (!res.ok || !res.runId) { set({ status: 'failed', failedStage: null, error: res.error ?? 'Could not continue the task.' }); return; }
      started = true;
      set({ runId: res.runId });
      await get().loadThread();
      if (!isCurrent()) return;
      const result = await pollRunToTerminal(res.runId, sessionId, {
        onStage: (s) => { if (isCurrent()) set({ status: s }); },
        onStep: () => { /* per-step markers come from the backend trace */ },
      });
      if (!isCurrent()) return;
      const terminal: DelegateStatus = result.verified ? 'completed' : 'needs_review';
      set({ result, status: terminal });
      await get().loadThread();
    } catch (err) {
      if (!isCurrent()) return;
      set({ status: 'failed', failedStage: started ? get().status : null, error: err instanceof Error ? err.message : String(err) });
      void get().loadThread();
    }
  },

  loadThread: async () => {
    const { sessionId } = get();
    if (!sessionId) return;
    const isCurrent = watchTask();
    try {
      const thread = await window.artha.delegate.thread(sessionId);
      if (isCurrent()) set({ thread });
    } catch { /* non-fatal */ }
  },

  openTask: async (sessionId, runId) => {
    // Reopen with the task's HONEST state. This used to hardcode
    // status:'completed', which re-asserted a completion the evidence may not
    // support — the exact false-completion this phase removed.
    const isCurrent = claimTask();
    set({ sessionId, runId, error: null, plan: null, result: null, status: 'reviewing', stopping: false });
    if (runId) {
      try {
        const st = await window.artha.delegate.status(runId, sessionId);
        if (!isCurrent()) return;
        if (st.status === 'failed') {
          // History records that it failed, not how far it got.
          set({ status: 'failed', failedStage: null, error: st.message || st.output || 'The task did not complete.' });
        } else if (st.status === 'running') {
          // The callbacks that started this run were silenced when the screen
          // moved on, so follow it from here or the result never appears.
          set({ status: 'executing' });
          await get().loadThread();
          if (!isCurrent()) return;
          try {
            const result = await pollRunToTerminal(runId, sessionId, {
              onStage: (s) => { if (isCurrent()) set({ status: s }); },
              onStep: () => { /* a reopened task has no plan to mark up */ },
            });
            if (!isCurrent()) return;
            set({ result, status: result.verified ? 'completed' : 'needs_review' });
          } catch (err) {
            if (!isCurrent()) return;
            set({ status: 'failed', failedStage: get().status, error: err instanceof Error ? err.message : String(err) });
          }
        } else {
          set({
            status: st.isComplete ? 'completed' : 'needs_review',
            result: {
              summary: st.output?.trim() || st.message,
              files: st.files ?? [],
              nextActions: st.requiredAction ? [st.requiredAction] : ['Continue this task with a follow-up'],
              verified: st.isComplete,
              outcomeLabel: st.label,
              outcomeMessage: st.message,
              requiredAction: st.requiredAction,
            },
          });
        }
      } catch {
        if (!isCurrent()) return;
        set({ status: 'needs_review' });   // never claim completed on a lookup failure
      }
    }
    await get().loadThread();
  },

  loadTasks: async () => {
    try {
      if (!window.artha?.delegate?.list) return;
      set({ tasks: await window.artha.delegate.list() });
    } catch { /* history is best-effort */ }
  },

  decide: async (decision) => {
    const { runId, sessionId, result } = get();
    if (!runId || !sessionId || !window.artha?.delegate?.decide) return;
    const isCurrent = watchTask();
    const res = await window.artha.delegate.decide(runId, sessionId, decision);
    if (!isCurrent()) return;
    if (!res.ok) { set({ error: res.error ?? 'Could not record your decision.' }); return; }
    if (decision === 'accepted') {
      // The projection now reports the task completed — reflect it honestly.
      set({
        status: 'completed',
        result: result ? { ...result, verified: true, outcomeLabel: res.label ?? 'Completed — verified', outcomeMessage: res.message ?? result.outcomeMessage, requiredAction: null } : result,
      });
    } else {
      // Rejected: stays in review. Prompt the user to say what to change (the
      // follow-up composer handles the actual continue).
      set({
        status: 'needs_review',
        result: result ? { ...result, requiredAction: 'Tell Artha what to change below, then send.' } : result,
      });
    }
    void get().loadThread();
  },
}));

/** Run the engine's execute phase, wiring its hooks to live store updates so
 *  the timeline animates and each plan step flips pending → running → done.
 *  Shared by the auto-run (safe) and confirm (approved) paths. */
async function runExecution(
  plan: DelegatePlan,
  set: (partial: Partial<DelegateState>) => void,
  get: () => DelegateState,
  isCurrent: () => boolean,
): Promise<void> {
  /** Mutate one step's status without losing the rest of the plan. */
  const setStep = (index: number, status: DelegatePlanStep['status']): void => {
    const current = get().plan;
    if (!current || !isCurrent()) return;
    const steps = current.steps.map((s) => (s.index === index ? { ...s, status } : s));
    set({ plan: { ...current, steps } });
  };

  try {
    const result = await delegateEngine.execute(plan, {
      onStage: (s) => { if (isCurrent()) set({ status: s }); },
      onStep: setStep,
      onIds: ({ runId, sessionId }) => { if (isCurrent()) set({ runId, sessionId }); },
    });
    if (!isCurrent()) return;
    // Honest terminal state: 'completed' ONLY when system-verified, else
    // 'needs_review'. Never force a green completed over an unverified run.
    const terminal: DelegateStatus = result.verified ? 'completed' : 'needs_review';
    set({ result, status: terminal });
    void get().loadThread();
    persist({
      status: terminal, goal: get().goal, plan: get().plan, result,
      runId: get().runId, sessionId: get().sessionId,
    });
  } catch (err) {
    if (!isCurrent()) return;
    set({ status: 'failed', failedStage: get().status, error: err instanceof Error ? err.message : String(err) });
    persist({
      status: 'failed', goal: get().goal, plan: get().plan, result: null,
      runId: get().runId, sessionId: get().sessionId,
    });
  }
}
