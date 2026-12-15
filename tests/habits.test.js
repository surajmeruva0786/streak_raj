import assert from 'node:assert/strict';
import test from 'node:test';
import { dayStart, everyDay, habitState, habitStats, indexHabitEntries } from '../public/habits.js';

const day = '2026-12-15';
const nextDay = '2026-12-16';
const checks = new Set();
const habit = (source, target) => ({ id: source, versions: [{ from: day, source, target, days: everyDay }] });
const meal = (id, calories, protein, date = day) => ({ id, at: dayStart(date), kind: 'food', calories, protein });
const outcome = (habit, entries, today = nextDay) => habitState(habit, day, today, checks, indexHabitEntries(entries)).status;

test('calories count at and below target, including exactly 150 kcal over', () => {
  const calories = habit('calories', 1800);
  assert.equal(outcome(calories, [meal('1', 1650, 0)]), 'done');
  assert.equal(outcome(calories, [meal('1', 1800, 0)]), 'done');
  assert.equal(outcome(calories, [meal('1', 1800, 0), meal('2', 150, 0)]), 'done');
  assert.equal(outcome(calories, [meal('1', 1950.1, 0)]), 'missed');
  assert.equal(outcome(calories, [meal('1', 1951, 0)], day), 'due');
});

test('protein counts above the target and fails at a shortfall of 30 g or more', () => {
  const protein = habit('protein', 70);
  assert.equal(outcome(protein, [meal('1', 100, 40)]), 'missed');
  assert.equal(outcome(protein, [meal('1', 100, 39.9)]), 'missed');
  assert.equal(outcome(protein, [meal('1', 100, 40.1)]), 'done');
  assert.equal(outcome(protein, [meal('1', 100, 35), meal('2', 100, 35)]), 'done');
  assert.equal(outcome(protein, [meal('1', 100, 200)]), 'done');
});

test('water, demo meals and meals outside the scheduled day do not qualify', () => {
  const water = { ...meal('water', 0, 0), litres: 1 };
  const entries = [water, meal('demo-1', 1800, 70), meal('tomorrow', 200, 70, nextDay)];
  for (const source of ['calories', 'protein']) {
    assert.equal(outcome(habit(source, 70), entries, day), 'due');
    assert.equal(outcome(habit(source, 70), entries), 'missed');
  }
  assert.equal(outcome(habit('water', 1), entries), 'done');
});

test('changing a food total recalculates the calorie streak', () => {
  const calories = habit('calories', 1800);
  const entries = [meal('1', 1850, 70), meal('2', 1800, 70, nextDay)];
  assert.equal(habitStats(calories, nextDay, checks, indexHabitEntries(entries)).current, 2);
  entries[0] = meal('1', 1951, 70);
  assert.equal(habitStats(calories, nextDay, checks, indexHabitEntries(entries)).current, 1);
});
