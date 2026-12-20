export const targets = {
  minutes: 240, calories: 1800, protein: 70, water: 4,
  steps: 10000, pushUps: 10, squats: 10,
};
export const quickSets = {
  push: { title: 'Push-ups', reps: 10 },
  squat: { title: 'Squats', reps: 10 },
};

export function dateKey(value = Date.now()) {
  const date = new Date(value);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

export function shiftDay(day, offset) {
  const date = new Date(day + 'T12:00:00');
  date.setDate(date.getDate() + offset);
  return dateKey(date);
}

export function localInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return dateKey(value) + 'T' + [date.getHours(), date.getMinutes()]
    .map((part) => String(part).padStart(2, '0')).join(':');
}

export function clock(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':');
}

export function elapsed(timer, now = Date.now()) {
  return (timer?.accumulated || 0) + (timer?.runningSince ? Math.max(0, now - timer.runningSince) : 0);
}

export function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? hours + 'h' + (remainder ? ' ' + remainder + 'm' : '') : remainder + 'm';
}

export function normalizeGoals(saved) {
  if (!saved || saved.water === undefined) {
    return { ...targets, minutes: saved?.minutes ?? targets.minutes };
  }
  return { ...targets, ...saved };
}

export function entryType(entry) {
  return entry.kind === 'food' && typeof entry.litres === 'number' ? 'water' : entry.kind;
}

export function stepTotalId(day) {
  return 'steps-total-' + day;
}

export function entriesForDay(entries, day) {
  const daily = entries.filter((entry) => dateKey(entry.at) === day);
  const steps = daily.filter((entry) => entry.kind === 'steps');
  if (!steps.length) return daily;

  const id = stepTotalId(day);
  const total = steps.find((entry) => entry.id === id) ?? {
    id, kind: 'steps', title: 'Steps',
    at: Math.max(...steps.map((entry) => entry.at)),
    steps: steps.reduce((sum, entry) => sum + entry.steps, 0),
  };
  return [...daily.filter((entry) => entry.kind !== 'steps'), total];
}

export function addExerciseReps(total, entry) {
  if (entry.mode === 'MMA') return;
  if (Array.isArray(entry.series)) {
    for (const row of entry.series) addExerciseReps(total, { title:entry.title, sets:1, reps:row.reps });
    return;
  }
  if (entry.mode === 'Run' || !Number.isSafeInteger(entry.sets) || entry.sets <= 0
      || !Number.isSafeInteger(entry.reps) || entry.reps <= 0) return;
  const exercise = String(entry.title ?? '').trim().toLowerCase();
  if (/^push[\s-]*ups?$/.test(exercise)) total.pushUps += entry.sets * entry.reps;
  if (/^squats?$/.test(exercise)) total.squats += entry.sets * entry.reps;
}

export function totals(entries) {
  return entries.reduce((sum, entry) => {
    if (entry.kind === 'steps') sum.steps += entry.steps;
    if (entry.kind === 'study') sum.seconds += entry.seconds;
    if (entry.kind === 'training') {
      sum.sets += ['Run','MMA'].includes(entry.mode) ? 0 : entry.series?.length ?? entry.sets;
      addExerciseReps(sum, entry);
    }
    if (entry.kind === 'food') {
      if (entryType(entry) === 'water') sum.water += entry.litres;
      else {
        sum.calories += entry.calories;
        sum.protein += entry.protein;
      }
    }
    return sum;
  }, { seconds: 0, sets: 0, calories: 0, protein: 0, water: 0, steps: 0, pushUps: 0, squats: 0 });
}

export function blank() {
  return { entries: [], tasks: [], personalGoals: [], habits: [], habitChecks: [], timer: null, goals: { ...targets } };
}
