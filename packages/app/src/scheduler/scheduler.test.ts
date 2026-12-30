/**
 * One-shot tasks whose time passed without a run are recorded as missed.
 * Uses an in-memory fake database and a fake node-schedule; all data is made up.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ScheduledTask } from './scheduler';

const fake = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  jobs: [] as { id: string; when: unknown }[],
}));

vi.mock('electron', () => ({ app: { getPath: () => 'unused' } }));
vi.mock('../notify', () => ({ sendNotification: vi.fn() }));
vi.mock('../sentry', () => ({
  startCheckIn: vi.fn(), finishCheckIn: vi.fn(), addBreadcrumb: vi.fn(), captureException: vi.fn(),
}));
vi.mock('node-schedule', () => ({
  scheduleJob: (id: string, when: unknown) => {
    fake.jobs.push({ id, when });
    return { cancel: vi.fn() };
  },
}));

// Understands only the statements the paths under test issue; other writes throw.
vi.mock('../db/schema', () => ({
  getDb: () => ({
    prepare: (sql: string) => ({
      all: () => [...fake.rows.values()].filter(r => r.is_enabled === 1).map(r => ({ ...r })),
      get: (id: string) => ({ ...fake.rows.get(id) }),
      run: (...args: unknown[]) => {
        if (sql.includes("last_status='missed'")) {
          Object.assign(fake.rows.get(args[1] as string)!, { is_enabled: 0, last_status: 'missed', last_detail: args[0] });
        } else if (sql.includes('last_status=NULL')) {
          Object.assign(fake.rows.get(args[0] as string)!, { last_status: null, last_detail: null });
        } else if (sql.includes('SET name=?')) {
          const [name, prompt, cron, fire_at, is_enabled, id] = args;
          Object.assign(fake.rows.get(id as string)!, { name, prompt, cron, fire_at, is_enabled });
        } else if (sql.includes('INSERT INTO scheduled_tasks')) {
          const [task_id, name, prompt, cron, fire_at] = args;
          seed({ task_id, name, prompt, cron, fire_at } as Partial<ScheduledTask>);
        } else {
          throw new Error(`Unexpected SQL: ${sql}`);
        }
      },
    }),
  }),
}));

import { SchedulerService, MISSED_DETAIL } from './scheduler';

const NOW = new Date('2030-01-15T12:00:00Z');
const nowSec = NOW.getTime() / 1000;
const PAST = nowSec - 3600;
const FUTURE = nowSec + 3600;

function seed(over: Partial<ScheduledTask>): void {
  const row: ScheduledTask = {
    task_id: 't1', name: 'Water the made-up plants', prompt: 'List three imaginary plants',
    cron: null, fire_at: PAST, is_enabled: 1, last_run_at: null, last_status: null,
    last_detail: null, run_count: 0, created_at: nowSec - 7200, ...over,
  };
  fake.rows.set(row.task_id, { ...row });
}

const runner = vi.fn(async () => {});
let service: SchedulerService;
const userJobs = () => fake.jobs.filter(j => j.id !== 'artha-health');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fake.rows.clear();
  fake.jobs.length = 0;
  runner.mockClear();
  service = new SchedulerService();
});

afterEach(() => {
  service.shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('missed one-shot tasks', () => {
  it('disables a never-run past task, records why, and never runs it', async () => {
    seed({});
    await service.init(runner);

    expect(fake.rows.get('t1')).toMatchObject({
      is_enabled: 0, last_status: 'missed', last_detail: MISSED_DETAIL, last_run_at: null, run_count: 0,
    });
    expect(userJobs()).toEqual([]);
    expect(runner).not.toHaveBeenCalled();
  });

  it('keeps the recorded status and detail of a task that has run before', async () => {
    seed({ last_run_at: PAST, last_status: 'unverified', last_detail: 'Made-up earlier result.', run_count: 1 });
    await service.init(runner);

    expect(fake.rows.get('t1')).toMatchObject({
      is_enabled: 1, last_status: 'unverified', last_detail: 'Made-up earlier result.',
    });
    expect(userJobs()).toEqual([]);
  });

  it('schedules future one-shot and repeating tasks as before', async () => {
    seed({ task_id: 'later', fire_at: FUTURE });
    seed({ task_id: 'daily', cron: '0 8 * * *', fire_at: null });
    await service.init(runner);

    expect(userJobs()).toEqual([
      { id: 'later', when: new Date(FUTURE * 1000) },
      { id: 'daily', when: '0 8 * * *' },
    ]);
    for (const id of ['later', 'daily']) {
      expect(fake.rows.get(id)).toMatchObject({ is_enabled: 1, last_status: null, last_detail: null });
    }
  });

  it('returns the missed row when a task is created with a past time', async () => {
    await service.init(runner);
    const task = service.create({ name: 'Made-up reminder', prompt: 'Say hello', fire_at: PAST });

    expect(task).toMatchObject({ is_enabled: 0, last_status: 'missed', last_detail: MISSED_DETAIL });
    expect(userJobs()).toEqual([]);
  });

  it('keeps a missed task disabled when it is resumed', async () => {
    seed({});
    await service.init(runner);

    expect(service.toggle('t1', true)).toMatchObject({ is_enabled: 0, last_status: 'missed' });
    expect(userJobs()).toEqual([]);
  });

  it('clears the missed status when given a new future time', async () => {
    seed({});
    await service.init(runner);
    const task = service.update('t1', { fire_at: FUTURE, is_enabled: 1 });

    expect(task).toMatchObject({ is_enabled: 1, last_status: null, last_detail: null });
    expect(userJobs()).toHaveLength(1);
  });
});
