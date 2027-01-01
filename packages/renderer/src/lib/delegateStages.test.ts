import { describe, it, expect } from 'vitest';
import type { DelegateStatus } from '../services/delegateService';
import { stageStates, type StageState } from './delegateStages';

const D: StageState = 'done';
const P: StageState = 'pending';

/** A Record, so a new status fails the typecheck until it has a case here. */
const EXPECTED: Record<DelegateStatus, StageState[]> = {
  idle:                  [P, P, P, P, P, P],
  understanding:         ['active', P, P, P, P, P],
  retrieving_context:    [D, 'active', P, P, P, P],
  planning:              [D, D, 'active', P, P, P],
  awaiting_confirmation: [D, D, 'paused', P, P, P],
  executing:             [D, D, D, 'active', P, P],
  reviewing:             [D, D, D, D, 'active', P],
  completed:             [D, D, D, D, D, D],
  needs_review:          [D, D, D, D, D, 'review'],
  failed:                [P, P, P, P, P, P],
};

describe('stageStates', () => {
  it.each(Object.entries(EXPECTED))('%s', (status, expected) => {
    expect(stageStates(status as DelegateStatus)).toEqual(expected);
  });

  it.each<[DelegateStatus, StageState[]]>([
    ['understanding',      ['failed', P, P, P, P, P]],
    ['retrieving_context', [D, 'failed', P, P, P, P]],
    ['planning',           [D, D, 'failed', P, P, P]],
    ['executing',          [D, D, D, 'failed', P, P]],
    ['reviewing',          [D, D, D, D, 'failed', P]],
  ])('failed during %s keeps the finished stages', (stage, expected) => {
    expect(stageStates('failed', stage)).toEqual(expected);
  });

  it('ignores an earlier failure once the task is running again', () => {
    expect(stageStates('executing', 'understanding')).toEqual(EXPECTED.executing);
  });
});
