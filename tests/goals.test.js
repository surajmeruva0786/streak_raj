import assert from 'node:assert/strict';
import test from 'node:test';
import { focusGoal, goalDeadline, goalEncouragement, readGoal } from '../public/goals.js';
import { checkId, habitState, habitStats, streakEncouragement } from '../public/habits.js';

const today = '2026-12-15';
const goal = { title: 'Finish operating systems', deadline: today, nextStep: 'Review paging', progress: 40 };

test('goals validate date-only deadlines and whole-number progress', () => {
  const fields = (values) => new Map(Object.entries({ ...goal, ...values }));
  assert.deepEqual(readGoal(fields({ title: '  Finish operating systems  ' })), goal);
  assert.throws(() => readGoal(fields({ deadline: '2026-02-29' })), /valid deadline/);
  assert.throws(() => readGoal(fields({ progress: '1.5' })), /whole-number/);
  assert.throws(() => readGoal(fields({ progress: '' })), /whole-number/);
  assert.throws(() => readGoal(fields({ progress: 101 })), /whole-number/);
});

test('today selects the closest active deadline and changes advice for due and overdue goals', () => {
  const upcoming = { ...goal, deadline: '2026-12-16' };
  const overdue = { ...goal, deadline: '2026-12-14' };
  const completed = { ...goal, progress: 100 };
  assert.equal(focusGoal([overdue, upcoming, completed], today), upcoming);
  assert.equal(focusGoal([overdue, completed], today), overdue);
  assert.equal(focusGoal([completed], today), undefined);
  assert.equal(goalDeadline(upcoming, today).label, 'Due tomorrow');
  assert.equal(goalDeadline(goal, today).label, 'Due today');
  assert.equal(goalDeadline(completed, '2026-12-16').label, 'Completed');
  assert.match(goalEncouragement(overdue, today), /new deadline/);
  assert.notEqual(goalEncouragement({ ...upcoming, nextStep: '' }, '2026-12-13'),
    goalEncouragement({ ...upcoming, nextStep: '' }, '2026-12-14'));
});

test('streak encouragement respects scheduled rest days and celebrates milestones', () => {
  const habit = { id: 'run', versions: [{ from: '2026-12-14', source: 'manual', target: 1, days: [1, 3, 5] }] };
  const checks = new Set([checkId(habit, '2026-12-14')]);
  const activity = new Map();
  const state = habitState(habit, today, today, checks, activity);
  const stats = habitStats(habit, today, checks, activity);
  assert.equal(state.status, 'off');
  assert.equal(stats.current, 1);
  assert.match(streakEncouragement(stats.current, state.status), /Rest day/);
  assert.match(streakEncouragement(3, 'done'), /Milestone reached/);
  assert.match(streakEncouragement(3, 'due'), /keeps your streak/);
});
