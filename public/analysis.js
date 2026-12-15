import { dateKey, entriesForDay, entryType, shiftDay, totals } from './model.js';
import { habitState, indexHabitEntries } from './habits.js';

export const analysisMetrics = [
  { key: 'study', label: 'Study time', unit: 'min', goal: 'minutes', color: 'violet' },
  { key: 'steps', label: 'Steps', unit: 'steps', goal: 'steps', color: 'mint' },
  { key: 'pushUps', label: 'Push-ups', unit: 'reps', goal: 'pushUps', color: 'violet' },
  { key: 'squats', label: 'Squats', unit: 'reps', goal: 'squats', color: 'mint' },
  { key: 'water', label: 'Water', unit: 'L', goal: 'water', color: 'blue' },
  { key: 'calories', label: 'Calories', unit: 'kcal', goal: 'calories', color: 'orange', ceiling: true },
  { key: 'protein', label: 'Protein', unit: 'g', goal: 'protein', color: 'blue' },
  { key: 'sets', label: 'Workout sets', unit: 'sets', color: 'violet' },
  { key: 'distance', label: 'Running distance', unit: 'km', color: 'mint' },
];

function groupByDay(entries) {
  const groups = new Map();
  for (const entry of entries) {
    if (entry.id.startsWith('demo-')) continue;
    const day = dateKey(entry.at);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(entry);
  }
  return groups;
}

function summarizeDay(day, raw) {
  const entries = entriesForDay(raw, day).sort((a, b) => b.at - a.at);
  const sum = totals(entries);
  const types = new Set(entries.map(entryType));
  const runs = entries.filter((entry) => entry.kind === 'training' && entry.mode === 'Run');
  return {
    day, entries,
    values: {
      study: types.has('study') ? Math.round(sum.seconds / 60) : null,
      steps: types.has('steps') ? sum.steps : null,
      pushUps: sum.pushUps || null,
      squats: sum.squats || null,
      water: types.has('water') ? sum.water : null,
      calories: types.has('food') ? sum.calories : null,
      protein: types.has('food') ? sum.protein : null,
      sets: sum.sets || null,
      distance: runs.length ? runs.reduce((total, run) => total + (run.distance ?? 0), 0) : null,
    },
  };
}

function metricSummary(metric, days, previous, goals) {
  const values = days.map(({ values }) => values[metric.key]).filter(Number.isFinite);
  const earlier = previous.map(({ values }) => values[metric.key]).filter(Number.isFinite);
  const mean = (items) => items.length ? items.reduce((a, b) => a + b, 0) / items.length : null;
  const average = mean(values);
  const previousAverage = mean(earlier);
  const target = goals[metric.goal] ?? null;
  return {
    ...metric, target, average, previousAverage, logged: values.length, previousLogged: earlier.length,
    hits: target === null ? null : values.filter((value) => metric.ceiling ? value <= target : value + 1e-9 >= target).length,
  };
}

export function buildAnalysis(entries, goals, end, range) {
  const groups = groupByDay(entries);
  const days = Array.from({ length: range * 2 }, (_, index) => {
    const day = shiftDay(end, index - range * 2 + 1);
    return summarizeDay(day, groups.get(day) ?? []);
  });
  const current = days.slice(range);
  const previous = days.slice(0, range);
  return {
    days: current,
    activeDays: current.filter((day) => day.entries.length).length,
    previousActiveDays: previous.filter((day) => day.entries.length).length,
    metrics: analysisMetrics.map((metric) => metricSummary(metric, current, previous, goals)),
  };
}

export function analysisHabits(habits, checks, entries, days, today) {
  const activity = indexHabitEntries(entries);
  const completed = new Set(checks.map(({ id }) => id));
  return habits.filter((habit) => !habit.deleting).map((habit) => {
    const statuses = days.filter(({ day }) => day <= today).map(({ day }) =>
      habitState(habit, day, today, completed, activity).status);
    const done = statuses.filter((status) => status === 'done').length;
    const missed = statuses.filter((status) => status === 'missed').length;
    const pending = statuses.filter((status) => status === 'due').length;
    return { habit, done, missed, pending, total: done + missed + pending };
  }).filter(({ total }) => total);
}
