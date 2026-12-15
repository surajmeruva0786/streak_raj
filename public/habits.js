const indiaDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const everyDay = [0, 1, 2, 3, 4, 5, 6];
export const sources = {
  manual: 'Manual check-in',
  study: 'Study time',
  water: 'Water intake',
  gym: 'Gym log',
};

export function habitDay(at = Date.now()) {
  const [day, month, year] = indiaDate.format(at).split('/');
  return year + '-' + month + '-' + day;
}

export function dayStart(day) {
  return Date.parse(day + 'T00:00:00+05:30');
}

export function moveHabitDay(day, days) {
  return new Date(Date.parse(day + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}

export function weekday(day) {
  return new Date(day + 'T00:00:00Z').getUTCDay();
}

export function checkId(habit, day) {
  return habit.id + '_' + day;
}

export function scheduleOn(habit, day) {
  return habit.versions.findLast((version) => version.from <= day);
}

export function indexHabitEntries(entries) {
  const days = new Map();
  for (const entry of entries) {
    if (entry.id.startsWith('demo-')) continue;
    const day = habitDay(entry.at);
    const progress = days.get(day) ?? { study: 0, water: 0, gym: 0 };
    if (entry.kind === 'study') progress.study += entry.seconds / 60;
    if (entry.kind === 'food' && Number.isFinite(entry.litres)) progress.water += entry.litres;
    if (entry.kind === 'training' && entry.mode === 'Gym') progress.gym = 1;
    days.set(day, progress);
  }
  return days;
}

export function habitState(habit, day, today, checks, activity) {
  const schedule = scheduleOn(habit, day);
  if (!schedule || (habit.archivedOn && day > habit.archivedOn) || !schedule.days.includes(weekday(day))) {
    return { status: 'off' };
  }
  const { source, target } = schedule;
  const amount = source === 'manual' ? Number(checks.has(checkId(habit, day))) : activity.get(day)?.[source] ?? 0;
  const status = day > today ? 'future' : amount + 1e-9 >= target ? 'done' : day === today ? 'due' : 'missed';
  return { status, source, target, amount };
}

export function habitStats(habit, today, checks, activity) {
  let current = 0;
  let best = 0;
  let completed = 0;
  const end = habit.archivedOn && habit.archivedOn < today ? habit.archivedOn : today;
  for (let day = habit.versions[0].from; day <= end; day = moveHabitDay(day, 1)) {
    const { status } = habitState(habit, day, today, checks, activity);
    if (status === 'missed' && day !== habit.archivedOn) current = 0;
    if (status === 'done') {
      current += 1;
      completed += 1;
      best = Math.max(best, current);
    }
  }
  return { current, best, completed };
}

export function updateHabit(habit, id, title, settings, today) {
  if (!habit) return { id, title, versions: [{ ...settings, from: today }] };
  const current = scheduleOn(habit, today);
  const versions = habit.versions.filter((version) => version.from <= today);
  if (current.source !== settings.source || current.target !== settings.target
      || current.days.join(',') !== settings.days.join(',')) {
    versions.push({ ...settings, from: moveHabitDay(today, 1) });
  }
  return { ...habit, title, versions };
}

export const streakMilestones = [3, 7, 14, 30, 60, 100, 365];

export function streakEncouragement(current, status) {
  if (status === 'done' && streakMilestones.includes(current)) return 'Milestone reached. Take a moment to celebrate!';
  if (status === 'off') return current ? 'Rest day. Your streak is safe until your next scheduled day.' : 'Your next scheduled day is a fresh start.';
  if (status === 'done') return 'Today is checked off. Come back on your next scheduled day.';
  return current ? 'One check-in today keeps your streak going.' : 'Check in today to light your first flame.';
}
