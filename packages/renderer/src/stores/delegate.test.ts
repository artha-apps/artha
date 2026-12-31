/**
 * Delegate store — updates from an abandoned run must never reach the screen or
 * saved state. The engine and the IPC bridge are mocked so each test controls
 * exactly when a plan, stage, step or result arrives.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DelegatePlan, DelegateResult, ExecuteHooks } from '../services/delegateService';

const mocks = vi.hoisted(() => {
  const saved = new Map<string, string>();
  const ipc = {
    cancel: vi.fn(),
    continue: vi.fn(),
    thread: vi.fn(),
    status: vi.fn(),
    decide: vi.fn(),
  };
  // Stubbed before the store is imported: it reads window at module load.
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => { saved.set(k, v); },
    },
    artha: { delegate: ipc },
  });
  return { saved, ipc, plan: vi.fn(), execute: vi.fn(), poll: vi.fn() };
});

vi.mock('../services/delegateService', () => ({
  delegateEngine: { plan: mocks.plan, execute: mocks.execute },
  pollRunToTerminal: mocks.poll,
}));

import { useDelegateStore } from './delegate';

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Let every pending promise continuation run. */
const flush = () => new Promise((r) => setTimeout(r, 0));

const store = () => useDelegateStore.getState();
const savedState = () => mocks.saved.get('artha.delegate.current.v1');

/** Everything on the store except its actions. */
function screen() {
  return Object.fromEntries(Object.entries(store()).filter(([, v]) => typeof v !== 'function'));
}

function makePlan(goal: string, requiresApproval = false): DelegatePlan {
  return {
    goal,
    summary: 'A made up plan',
    steps: [{ index: 0, description: 'Do the thing', tools: [], status: 'pending' }],
    expectedOutput: 'A result',
    requiresApproval,
  };
}

const RESULT: DelegateResult = { summary: 'Old result', files: [], nextActions: [], verified: true };

/** Submit a goal and stop once it is executing, holding the run's hooks. */
async function startRun(goal: string) {
  const run = deferred<DelegateResult>();
  let hooks!: ExecuteHooks;
  mocks.plan.mockResolvedValueOnce(makePlan(goal));
  mocks.execute.mockImplementationOnce((_plan: DelegatePlan, h: ExecuteHooks) => {
    hooks = h;
    h.onStage('executing');
    return run.promise;
  });
  const done = store().submit(goal);
  await flush();
  return { run, hooks, done };
}

/** Send every kind of update the old run can still produce. */
function sendLateUpdates(hooks: ExecuteHooks) {
  hooks.onIds?.({ runId: 'old-run', sessionId: 'old-session' });
  hooks.onStage('reviewing');
  hooks.onStep(0, 'done');
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.ipc.thread.mockResolvedValue([]);
  store().reset();
});

describe('after New task', () => {
  it('ignores late stage, step, id and success updates', async () => {
    const { run, hooks, done } = await startRun('old goal');
    store().reset();
    const before = screen();
    const savedBefore = savedState();

    sendLateUpdates(hooks);
    run.resolve(RESULT);
    await done;

    expect(screen()).toEqual(before);
    expect(savedState()).toBe(savedBefore);
  });

  it('ignores a late failure', async () => {
    const { run, done } = await startRun('old goal');
    store().reset();
    const before = screen();
    const savedBefore = savedState();

    run.reject(new Error('old failure'));
    await done;

    expect(screen()).toEqual(before);
    expect(savedState()).toBe(savedBefore);
  });

  it.each([false, true])('ignores a late plan and starts no run (needs approval: %s)', async (approval) => {
    const plan = deferred<DelegatePlan>();
    let onStage!: ExecuteHooks['onStage'];
    mocks.plan.mockImplementationOnce((_goal: string, s: ExecuteHooks['onStage']) => {
      onStage = s;
      return plan.promise;
    });
    const done = store().submit('old goal');
    store().reset();
    const before = screen();
    const savedBefore = savedState();

    onStage('planning');
    plan.resolve(makePlan('old goal', approval));
    await done;

    expect(mocks.execute).not.toHaveBeenCalled();
    expect(screen()).toEqual(before);
    expect(savedState()).toBe(savedBefore);
  });

  it('ignores a late planning failure', async () => {
    const plan = deferred<DelegatePlan>();
    mocks.plan.mockReturnValueOnce(plan.promise);
    const done = store().submit('old goal');
    store().reset();
    const before = screen();

    plan.reject(new Error('old failure'));
    await done;

    expect(screen()).toEqual(before);
  });

  it('ignores a late update from a plan the user approved', async () => {
    mocks.plan.mockResolvedValueOnce(makePlan('old goal', true));
    await store().submit('old goal');
    const run = deferred<DelegateResult>();
    mocks.execute.mockReturnValueOnce(run.promise);
    const done = store().confirm();
    store().reset();
    const before = screen();
    const savedBefore = savedState();

    run.resolve(RESULT);
    await done;

    expect(screen()).toEqual(before);
    expect(savedState()).toBe(savedBefore);
  });

  it('ignores a late stop error', async () => {
    const { hooks } = await startRun('old goal');
    hooks.onIds?.({ runId: 'old-run', sessionId: 'old-session' });
    const cancel = deferred<{ ok: boolean; error?: string }>();
    mocks.ipc.cancel.mockReturnValueOnce(cancel.promise);
    const stopping = store().stop();
    store().reset();
    const before = screen();

    cancel.resolve({ ok: false, error: 'old stop error' });
    await stopping;

    expect(screen()).toEqual(before);
  });
});

describe('after opening another task', () => {
  beforeEach(() => {
    mocks.ipc.status.mockResolvedValue({
      status: 'needs_review', isComplete: false, output: 'Other result', message: 'Check it', label: 'Ready',
    });
  });

  it.each(['success', 'failure'])('ignores a late %s from the older run', async (outcome) => {
    const { run, hooks, done } = await startRun('old goal');
    await store().openTask('other-session', 'other-run');
    const before = screen();
    const savedBefore = savedState();

    sendLateUpdates(hooks);
    if (outcome === 'success') run.resolve(RESULT);
    else run.reject(new Error('old failure'));
    await done;

    expect(screen()).toEqual(before);
    expect(savedState()).toBe(savedBefore);
  });

  it('ignores a slower lookup for a task opened earlier', async () => {
    const slow = deferred<unknown>();
    mocks.ipc.status.mockReturnValueOnce(slow.promise);
    const first = store().openTask('first-session', 'first-run');
    await store().openTask('other-session', 'other-run');
    const before = screen();

    slow.resolve({ status: 'failed', message: 'old failure' });
    await first;

    expect(screen()).toEqual(before);
  });

  it('ignores a slower conversation from a task opened earlier', async () => {
    const slow = deferred<unknown[]>();
    mocks.ipc.thread.mockReturnValueOnce(slow.promise);
    const first = store().openTask('first-session', null);
    await store().openTask('other-session', 'other-run');
    const before = screen();

    slow.resolve([{ sender_type: 'user', content: 'old message', created_at: 1 }]);
    await first;

    expect(screen()).toEqual(before);
  });

  it('ignores a late decision on the earlier task', async () => {
    await store().openTask('first-session', 'first-run');
    const decision = deferred<{ ok: boolean }>();
    mocks.ipc.decide.mockReturnValueOnce(decision.promise);
    const deciding = store().decide('accepted');
    await store().openTask('other-session', 'other-run');
    const before = screen();

    decision.resolve({ ok: true });
    await deciding;

    expect(screen()).toEqual(before);
  });
});

describe('reopening a task that is still running', () => {
  /** Abandon a run with New task, then reopen it while the backend is busy. */
  async function reopen() {
    const original = await startRun('old goal');
    original.hooks.onIds?.({ runId: 'old-run', sessionId: 'old-session' });
    store().reset();
    mocks.ipc.status.mockResolvedValueOnce({ status: 'running' });
    const poll = deferred<DelegateResult>();
    let hooks!: ExecuteHooks;
    mocks.poll.mockImplementationOnce((_r: string, _s: string, h: ExecuteHooks) => {
      hooks = h;
      return poll.promise;
    });
    const done = store().openTask('old-session', 'old-run');
    await flush();
    return { poll, done, hooks };
  }

  it('keeps tracking it until the result arrives', async () => {
    const { poll, done, hooks } = await reopen();
    expect(store().status).toBe('executing');
    expect(mocks.poll).toHaveBeenCalledWith('old-run', 'old-session', expect.anything());

    hooks.onStage('reviewing');
    expect(store().status).toBe('reviewing');
    poll.resolve(RESULT);
    await done;

    expect(store().status).toBe('completed');
    expect(store().result).toEqual(RESULT);
  });

  it('shows a failure that arrives later', async () => {
    const { poll, done } = await reopen();

    poll.reject(new Error('run failed'));
    await done;

    expect(store().status).toBe('failed');
    expect(store().error).toBe('run failed');
  });

  it('stops tracking it after New task', async () => {
    const { poll, done, hooks } = await reopen();
    store().reset();
    const before = screen();

    hooks.onStage('reviewing');
    poll.resolve(RESULT);
    await done;

    expect(screen()).toEqual(before);
  });
});

describe('after a follow-up', () => {
  it('ignores late updates from the older run', async () => {
    const { run, hooks, done } = await startRun('old goal');
    hooks.onIds?.({ runId: 'old-run', sessionId: 'session' });
    mocks.ipc.continue.mockResolvedValueOnce({ ok: true, runId: 'new-run' });
    mocks.poll.mockReturnValueOnce(new Promise(() => { /* stays running */ }));
    void store().continueTask('try again');
    await flush();
    const before = screen();
    const savedBefore = savedState();

    hooks.onStage('completed');
    hooks.onStep(0, 'failed');
    run.resolve(RESULT);
    await done;

    expect(screen()).toEqual(before);
    expect(savedState()).toBe(savedBefore);
  });

  it('ignores a follow-up that finishes after New task', async () => {
    await store().openTask('session', null);
    const poll = deferred<DelegateResult>();
    let hooks!: ExecuteHooks;
    mocks.ipc.continue.mockResolvedValueOnce({ ok: true, runId: 'new-run' });
    mocks.poll.mockImplementationOnce((_r: string, _s: string, h: ExecuteHooks) => {
      hooks = h;
      return poll.promise;
    });
    const done = store().continueTask('try again');
    await flush();
    store().reset();
    const before = screen();

    hooks.onStage('reviewing');
    poll.resolve(RESULT);
    await done;

    expect(screen()).toEqual(before);
  });
});

describe('the stage a failure happened on', () => {
  it('is the planning stage that was active', async () => {
    mocks.plan.mockImplementationOnce(async (_goal: string, onStage: ExecuteHooks['onStage']) => {
      onStage('retrieving_context');
      throw new Error('planning broke');
    });
    await store().submit('a goal');

    expect(store().status).toBe('failed');
    expect(store().failedStage).toBe('retrieving_context');
  });

  it.each(['executing', 'reviewing'] as const)('is %s when the run fails there', async (stage) => {
    const { run, hooks, done } = await startRun('a goal');
    hooks.onStage(stage);
    run.reject(new Error('run broke'));
    await done;

    expect(store().failedStage).toBe(stage);
  });

  it('is unknown for a failed task reopened from history, even after an earlier failure', async () => {
    const { run, done } = await startRun('a goal');
    run.reject(new Error('run broke'));
    await done;

    mocks.ipc.status.mockResolvedValueOnce({ status: 'failed', message: 'old failure' });
    await store().openTask('old-session', 'old-run');

    expect(store().status).toBe('failed');
    expect(store().failedStage).toBeNull();
  });

  it('is executing when a reopened running task fails', async () => {
    mocks.ipc.status.mockResolvedValueOnce({ status: 'running' });
    mocks.poll.mockRejectedValueOnce(new Error('run broke'));
    await store().openTask('session', 'run');

    expect(store().failedStage).toBe('executing');
  });

  it('is unknown when a follow-up never starts', async () => {
    await store().openTask('session', null);
    mocks.ipc.continue.mockResolvedValueOnce({ ok: false });
    await store().continueTask('try again');

    expect(store().status).toBe('failed');
    expect(store().failedStage).toBeNull();
  });

  it('is executing when a started follow-up fails', async () => {
    await store().openTask('session', null);
    mocks.ipc.continue.mockResolvedValueOnce({ ok: true, runId: 'new-run' });
    mocks.poll.mockRejectedValueOnce(new Error('run broke'));
    await store().continueTask('try again');

    expect(store().failedStage).toBe('executing');
  });
});
