import assert from 'node:assert/strict';
import test from 'node:test';
import { analysisHabits, buildAnalysis } from '../public/analysis.js';
import { everyDay } from '../public/habits.js';
import { stepTotalId, targets } from '../public/model.js';

const entry = (id, day, values) => ({ id, at: new Date(day + 'T12:00:00').getTime(), ...values });
const end = '2026-12-15';

test('analysis uses the saved daily step total and keeps zero separate from an unlogged day', () => {
  const entries = [
    entry('old', end, { kind: 'steps', steps: 3500 }),
    entry(stepTotalId(end), end, { kind: 'steps', steps: 0 }),
    entry(stepTotalId('2026-12-14'), '2026-12-14', { kind: 'steps', steps: 12000 }),
    entry(stepTotalId('2026-12-08'), '2026-12-08', { kind: 'steps', steps: 7000 }),
    entry('demo-exclude', '2026-12-13', { kind: 'steps', steps: 100000 }),
  ];
  const result = buildAnalysis(entries, targets, end, 7);
  assert.equal(result.days.length, 7);
  assert.equal(result.activeDays, 2);
  assert.equal(result.previousActiveDays, 1);
  const steps = result.metrics.find(({ key }) => key === 'steps');
  assert.deepEqual([steps.logged, steps.hits, steps.average, steps.previousAverage], [2, 1, 6000, 7000]);
  assert.deepEqual(result.days.slice(-3).map(({ values }) => values.steps), [null, 12000, 0]);
  assert.equal(result.days.at(-1).entries.length, 1);
});

test('analysis shows nutrition, workout and study metrics across a 30-day range', () => {
  const earlier = '2026-11-20';
  const result = buildAnalysis([
    entry('meal', earlier, { kind: 'food', calories: 1750, protein: 75 }),
    entry('drink', earlier, { kind: 'food', litres: 2.5 }),
    entry('push', earlier, { kind: 'training', mode: 'Quick set', title: 'Push-ups', sets: 2, reps: 12 }),
    entry('run', earlier, { kind: 'training', mode: 'Run', distance: 4.5 }),
    entry('study', earlier, { kind: 'study', title: 'DBMS', seconds: 3600 }),
  ], targets, end, 30);
  const row = result.days.find(({ day }) => day === earlier);
  assert.deepEqual(row.values, {
    study: 60, steps: null, pushUps: 24, squats: null, water: 2.5,
    calories: 1750, protein: 75, sets: 2, volume:null, rounds:null, mma:null, distance: 4.5,
  });
  const summary = Object.fromEntries(result.metrics.map(({ key, hits }) => [key, hits]));
  assert.deepEqual([summary.calories, summary.protein, summary.water, summary.distance], [1, 1, 0, null]);
});

test('habit analysis separates missed days from today’s pending check-in', () => {
  const habit = { id: 'walk', title: 'Walk daily', versions: [
    { from: '2026-12-13', source: 'steps', target: 1000, days: everyDay },
  ] };
  const entries = [entry('old', '2026-12-13', { kind: 'steps', steps: 2000 })];
  const { days } = buildAnalysis(entries, targets, end, 7);
  assert.deepEqual(analysisHabits([habit], [], entries, days, end),
    [{ habit, statuses: ['off','off','off','off','done','missed','due'], done: 1, missed: 1, pending: 1, total: 3 }]);
});
