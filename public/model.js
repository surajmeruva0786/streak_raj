export const targets = { minutes: 240, calories: 1800, protein: 70, water: 4 };
export function profileStorageKey(profileId) {
  return profileId === 'raji' ? 'streak.dashboard.v1.raji' : 'streak.dashboard.v1';
}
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

export function totals(entries) {
  return entries.reduce((sum, entry) => {
    if (entry.kind === 'study') sum.seconds += entry.seconds;
    if (entry.kind === 'training') sum.sets += entry.mode === 'Run' ? 0 : entry.sets;
    if (entry.kind === 'food') {
      if (entryType(entry) === 'water') sum.water += entry.litres;
      else {
        sum.calories += entry.calories;
        sum.protein += entry.protein;
      }
    }
    return sum;
  }, { seconds: 0, sets: 0, calories: 0, protein: 0, water: 0 });
}

export function blank() {
  return { entries: [], tasks: [], habits: [], habitChecks: [], timer: null, goals: { ...targets }, demo: false };
}

export function sample() {
  const day = dateKey();
  const at = (time, key = day) => new Date(key + 'T' + time).getTime();
  const entry = (id, kind, title, time, details, date = day) => (
    { id, kind, title, at: at(time, date), ...details }
  );
  return {
    ...blank(), demo: true,
    entries: [
      entry('demo-1', 'study', 'Computer Networks', '10:30', { seconds: 4500, note: 'Subnetting and routing' }),
      entry('demo-2', 'food', 'Protein oats and eggs', '09:05', { calories: 480, protein: 41 }),
      entry('demo-3', 'training', quickSets.push.title, '08:20', { mode: 'Quick set', reps: quickSets.push.reps, sets: 1 }),
      entry('demo-4', 'training', quickSets.squat.title, '08:05', { mode: 'Quick set', reps: quickSets.squat.reps, sets: 1 }),
      entry('demo-5', 'food', 'Lunch and protein shake', '12:15', { calories: 760, protein: 55 }),
      entry('demo-water', 'food', 'Water', '11:00', { litres: 0.75, calories: 0, protein: 0 }),
      ...[93, 155, 106, 205, 142, 174].map((minutes, index) =>
        entry('demo-week-' + index, 'study', 'GATE prep', '15:00',
          { seconds: minutes * 60, note: '' }, shiftDay(day, index - 6))),
    ],
    tasks: [
      { id: 'demo-task-1', title: 'Submit RIP lab', subject: 'Computer Networks', due: at('23:59'), remind: null, done: false },
      { id: 'demo-task-2', title: 'Practice subnetting PYQs', subject: 'GATE prep', due: at('18:00', shiftDay(day, 1)), remind: null, done: false },
      { id: 'demo-task-3', title: 'Review decision tree notes', subject: 'Machine Learning', due: at('18:00', shiftDay(day, 2)), remind: null, done: false },
    ],
  };
}

export function loadLocal(profileId) {
  try {
    const previous = localStorage.getItem(profileStorageKey(profileId));
    if (!previous) return profileId === 'raji' ? blank() : sample();
    const saved = JSON.parse(previous);
    return { ...blank(), ...saved, goals: normalizeGoals(saved.goals) };
  } catch {
    return blank();
  }
}

export function loadSharedLocal() {
  const raj = loadLocal('raj');
  if (raj.rajiLogsMerged) return raj;
  try {
    const sharedKey = profileStorageKey('raj');
    if (!localStorage.getItem(profileStorageKey('raji'))) return raj;
    const raji = loadLocal('raji');
    const shared = { ...raj, rajiLogsMerged: true, timer: raj.timer ?? raji.timer };
    if (!localStorage.getItem(sharedKey)) shared.goals = raji.goals;
    for (const type of ['entries', 'tasks', 'habits', 'habitChecks']) {
      const existing = new Set(raj[type].map(({ id }) => id));
      shared[type] = [...raj[type], ...raji[type].filter(({ id }) => !existing.has(id))];
    }
    try { localStorage.setItem(sharedKey, JSON.stringify(shared)); }
    catch { /* Keep the combined data available even if storage is unavailable. */ }
    return shared;
  } catch {
    return raj;
  }
}
