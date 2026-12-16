import assert from 'node:assert/strict';
import test from 'node:test';
import { stepTotalId } from '../public/model.js';
import { dayStart, everyDay, habitState, habitStats, streakStatus, streakDeadline, indexHabitEntries, sources, updateHabit } from '../public/habits.js';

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

test('Nutrition is one choice and both daily totals must pass their original thresholds', () => {
  assert.ok(sources.nutrition);
  assert.equal(sources.calories, undefined);
  assert.equal(sources.protein, undefined);
  const nutrition = habit('nutrition', { calories: 1800, protein: 70 });
  assert.equal(outcome(nutrition, [meal('1', 1200, 35), meal('2', 750, 10)]), 'done');
  assert.equal(outcome(nutrition, [meal('1', 1950, 40)]), 'missed');
  assert.equal(outcome(nutrition, [meal('1', 1951, 90)]), 'missed');
  assert.equal(outcome(nutrition, [meal('1', 1100, 41)]), 'done');
  assert.equal(outcome(nutrition, [{ ...meal('water', 0, 0), litres: 2 }]), 'missed');
});

test('switching a legacy habit to Nutrition preserves past results and starts both targets tomorrow', () => {
  const legacy = habit('calories', 1800);
  const settings = { source: 'nutrition', target: { calories: 1800, protein: 70 }, days: everyDay };
  const combined = updateHabit(legacy, legacy.id, 'Nutrition', settings, day);
  const entries = indexHabitEntries([meal('1', 1800, 10), meal('2', 1800, 10, nextDay)]);
  assert.equal(habitState(combined, day, nextDay, checks, entries).status, 'done');
  assert.equal(habitState(combined, nextDay, nextDay, checks, entries).status, 'due');
  const same = updateHabit(combined, combined.id, 'Nutrition', { ...settings, target: { ...settings.target } }, nextDay);
  assert.deepEqual(same.versions, combined.versions);
  const changed = updateHabit(combined, combined.id, 'Nutrition', { ...settings, target: { calories: 1800, protein: 80 } }, nextDay);
  assert.equal(changed.versions.at(-1).target.protein, 80);
  assert.equal(changed.versions.at(-1).from, '2026-12-17');
});

test('step habits use the replacement total and fall back to old entries when needed', () => {
  assert.equal(sources.steps, 'Steps logged');
  const walking = habit('steps', 10000);
  const old = [
    { id: 'steps-1', kind: 'steps', at: dayStart(day), steps: 6000 },
    { id: 'steps-2', kind: 'steps', at: dayStart(day), steps: 4000 },
  ];
  const update = { id: stepTotalId(day), kind: 'steps', at: dayStart(day), steps: 9999 };
  assert.equal(outcome(walking, old), 'done');
  assert.equal(outcome(walking, [update, ...old], day), 'due');
  assert.equal(outcome(walking, [...old, { ...update, steps: 0 }]), 'missed');
  assert.equal(outcome(walking, [...old, { ...update, steps: 10000 }]), 'done');
  assert.equal(outcome(walking, []), 'missed');
  assert.equal(outcome(walking, [{ ...update, id: stepTotalId(nextDay), at: dayStart(nextDay), steps: 12000 }]), 'missed');
});

test('the combined activity habit needs the step total and both exercise totals on the same day', () => {
  assert.equal(sources.movement, 'Steps + push-ups + squats');
  const movement = habit('movement', { steps: 10000, pushUps: 20, squats: 30 });
  const steps = { id: stepTotalId(day), kind: 'steps', at: dayStart(day), steps: 10000 };
  const quickPush = { id: 'quick', kind: 'training', title: 'Push-ups', mode: 'Quick set', at: dayStart(day), sets: 1, reps: 10 };
  const pushUps = { ...quickPush, id: 'push', title: 'push ups', mode: 'Calisthenics', sets: 2, reps: 5 };
  const squats = { ...quickPush, id: 'squats', title: 'Squat', mode: 'Gym', sets: 3, reps: 10 };
  const entries = [steps, quickPush, pushUps, squats];
  assert.equal(outcome(movement, entries), 'done');
  assert.equal(outcome(movement, [steps, quickPush, squats], day), 'due');
  assert.equal(outcome(movement, [steps, quickPush, pushUps, { ...squats, at: dayStart(nextDay) }]), 'missed');
  assert.equal(outcome(movement, [steps, quickPush, pushUps, { ...squats, title: 'Bench press' }]), 'missed');
  assert.equal(outcome(movement, [steps, quickPush, pushUps, { ...squats, mode: 'Run' }]), 'missed');
  assert.equal(outcome(movement, [steps, quickPush, pushUps, { ...squats, reps: 0, hold: 30 }]), 'missed');
  assert.equal(outcome(movement, [{ ...steps, steps: 9999 }, quickPush, pushUps, squats]), 'missed');
  assert.deepEqual(habitState(movement, day, day, checks, indexHabitEntries(entries)).movement,
    { steps: 10000, pushUps: 20, squats: 30 });
});

test('editing one activity target starts a new version while saving the same targets preserves history', () => {
  const target = { steps: 10000, pushUps: 20, squats: 30 };
  const movement = habit('movement', target);
  const settings = { source: 'movement', target: { squats: 30, ...target }, days: everyDay };
  const unchanged = updateHabit(movement, movement.id, 'Daily movement', settings, day);
  assert.deepEqual(unchanged.versions, movement.versions);
  const changed = updateHabit(movement, movement.id, 'Daily movement', { ...settings, target: { ...target, squats: 40 } }, day);
  assert.deepEqual(changed.versions[0].target, target);
  assert.equal(changed.versions[1].from, nextDay);
  assert.equal(changed.versions[1].target.squats, 40);
});

test('only open streaks due today are at risk and checking in removes risk', () => {
  const manual = habit('manual', 1);
  const completed = new Set(['manual_' + day]);
  const status = (item,date) => {
    const state = habitState(item,date,date,completed,new Map());
    return streakStatus(item,state,habitStats(item,date,completed,new Map()).current);
  };
  assert.equal(status(manual,day),'earned');
  assert.equal(status(manual,nextDay),'risk');
  assert.equal(status({...manual, archivedOn:nextDay},nextDay),'rest');
  assert.equal(status({...manual, deleting:true},nextDay),'rest');
  assert.equal(status(manual,'2026-12-17'),'start');
  const weekly = { ...manual, versions:[{...manual.versions[0], days:[2]}] };
  assert.equal(status(weekly,nextDay),'rest');
  completed.add('manual_' + nextDay);
  assert.equal(status(manual,nextDay),'earned');
});

test('a later food entry can put a nutrition streak back at risk', () => {
  const macros = habit('nutrition',{calories:2000,protein:100});
  const logs = [meal('a',1800,100),meal('b',2000,100,nextDay)];
  const status = () => {
    const activity = indexHabitEntries(logs);
    return streakStatus(macros,habitState(macros,nextDay,nextDay,checks,activity),
      habitStats(macros,nextDay,checks,activity).current);
  };
  assert.equal(status(),'earned');
  logs.push(meal('c',151,0,nextDay));
  assert.equal(status(),'risk');
});

test('countdown highlights the last three hours and resets at midnight IST', () => {
  const midnight = Date.parse('2026-12-16T18:30:00Z');
  assert.deepEqual(streakDeadline(midnight - 10800001),{urgent:false,left:'3h 1m'});
  assert.deepEqual(streakDeadline(midnight - 10800000),{urgent:true,left:'3h 0m'});
  assert.deepEqual(streakDeadline(midnight - 1),{urgent:true,left:'1m'});
  assert.deepEqual(streakDeadline(midnight),{urgent:false,left:'24h 0m'});
});
