import { addExerciseReps, stepTotalId } from './model.js';

const indiaDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const everyDay = [0, 1, 2, 3, 4, 5, 6];
export const sources = {
  manual: 'Manual check-in',
  study: 'Study time',
  water: 'Water intake',
  steps: 'Steps logged',
  movement: 'Steps + push-ups + squats',
  nutrition: 'Nutrition (calories + protein)',
  gym: 'Gym log',
};

export const calorieAllowance = 150;
export const proteinShortfall = 30;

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
    const progress = days.get(day) ?? {
      study: 0, water: 0, gym: 0, calories: 0, protein: 0, foodLogged: false, steps: 0, pushUps: 0, squats: 0,
    };
    if (entry.kind === 'study') progress.study += entry.seconds / 60;
    if (entry.kind === 'steps') {
      if (entry.id === stepTotalId(day)) progress.stepTotal = entry.steps;
      else progress.steps += entry.steps;
    }
    if (entry.kind === 'food') {
      if (typeof entry.litres === 'number') {
        if (Number.isFinite(entry.litres)) progress.water += entry.litres;
      } else {
        if (Number.isFinite(entry.calories)) progress.calories += entry.calories;
        if (Number.isFinite(entry.protein)) progress.protein += entry.protein;
        progress.foodLogged ||= Number.isFinite(entry.calories) || Number.isFinite(entry.protein);
      }
    }
    if (entry.kind === 'training') {
      if (entry.mode === 'Gym') progress.gym = 1;
      addExerciseReps(progress, entry);
    }
    days.set(day, progress);
  }
  for (const progress of days.values()) progress.steps = progress.stepTotal ?? progress.steps;
  return days;
}

export function habitState(habit, day, today, checks, activity) {
  const schedule = scheduleOn(habit, day);
  if (!schedule || (habit.archivedOn && day > habit.archivedOn) || !schedule.days.includes(weekday(day))) {
    return { status: 'off' };
  }
  const { source, target } = schedule;
  const progress = activity.get(day);
  const amount = source === 'manual' ? Number(checks.has(checkId(habit, day))) : progress?.[source] ?? 0;
  const foodLogged = progress?.foodLogged === true;
  const calories = progress?.calories ?? 0;
  const protein = progress?.protein ?? 0;
  const calorieTarget = source === 'nutrition' ? target.calories : target;
  const proteinTarget = source === 'nutrition' ? target.protein : target;
  const caloriesMet = foodLogged && calories <= calorieTarget + calorieAllowance + 1e-9;
  const proteinMet = foodLogged && protein - (proteinTarget - proteinShortfall) > 1e-9;
  let qualifies = amount + 1e-9 >= target;
  if (source === 'calories') qualifies = caloriesMet;
  if (source === 'protein') qualifies = proteinMet;
  if (source === 'nutrition') qualifies = caloriesMet && proteinMet;
  const movement = source === 'movement'
    ? { steps: progress?.steps ?? 0, pushUps: progress?.pushUps ?? 0, squats: progress?.squats ?? 0 }
    : undefined;
  if (movement) qualifies = Object.keys(movement).every((key) => movement[key] >= target[key]);
  const status = day > today ? 'future' : qualifies ? 'done' : day === today ? 'due' : 'missed';
  return { status, source, target, amount, foodLogged, calories, protein, caloriesMet, proteinMet, movement };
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
  const sameTarget = typeof current.target === 'object' && typeof settings.target === 'object'
    ? Object.keys(current.target).length === Object.keys(settings.target).length
      && Object.entries(settings.target).every(([key, value]) => current.target[key] === value)
    : current.target === settings.target;
  if (current.source !== settings.source || !sameTarget || current.days.join(',') !== settings.days.join(',')) {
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

export function streakStatus(habit, state, current) {
  if (habit.deleting || habit.archivedOn || state.status === 'off') return 'rest';
  if (state.status === 'done') return 'earned';
  return current > 0 && state.status === 'due' ? 'risk' : 'start';
}

export function streakDeadline(now = Date.now()) {
  const midnight = dayStart(moveHabitDay(habitDay(now), 1));
  const minutes = Math.ceil((midnight - now) / 60000);
  const hours = Math.floor(minutes / 60);
  const left = (hours ? hours + 'h ' : '') + minutes % 60 + 'm';
  return { urgent: minutes <= 180, left };
}
