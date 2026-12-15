import { dayStart, moveHabitDay } from './habits.js';

export function goalDeadline(goal, today) {
  const days = Math.round((dayStart(goal.deadline) - dayStart(today)) / 86400000);
  if (goal.progress === 100) return { label: 'Completed', tone: 'complete' };
  if (days === 0) return { label: 'Due today', tone: 'urgent' };
  if (days < 0) return { label: 'Overdue', tone: 'urgent' };
  return { label: days === 1 ? 'Due tomorrow' : days + ' days left', tone: days <= 3 ? 'urgent' : '' };
}

export function goalOrder(goals) {
  return [...goals].sort((a, b) => a.deadline.localeCompare(b.deadline) || a.title.localeCompare(b.title));
}

export function focusGoal(goals, today) {
  const active = goalOrder(goals.filter((goal) => goal.progress < 100));
  return active.find((goal) => goal.deadline >= today) ?? active.at(-1);
}

function dailyLine(today, lines) {
  return lines[Math.floor(Date.parse(today + 'T00:00:00Z') / 86400000) % lines.length];
}

export function goalEncouragement(goal, today) {
  if (goal.deadline < today) return 'Give this goal a new deadline or choose one step you can finish today.';
  if (goal.deadline === today) return 'Your deadline is today. Start with the smallest thing that moves it forward.';
  if (goal.nextStep) return 'Your next step is ready. Give it a spot on today’s calendar.';
  return dailyLine(today, [
    'Make a little progress today. What could you do in ten minutes?',
    'Pick one thing you can finish today that gets you closer.',
    'Take the first step before you worry about the rest.',
  ]);
}

export function readGoal(fields) {
  const title = String(fields.get('title') ?? '').trim();
  const deadline = String(fields.get('deadline') ?? '');
  const nextStep = String(fields.get('nextStep') ?? '').trim();
  const rawProgress = String(fields.get('progress') ?? '').trim();
  const progress = Number(rawProgress);
  if (!title || title.length > 140 || nextStep.length > 140) throw new Error('Use up to 140 characters for the goal and next step.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || !Number.isFinite(dayStart(deadline))
      || moveHabitDay(deadline, 0) !== deadline) throw new Error('Enter a valid deadline.');
  if (!rawProgress || !Number.isInteger(progress) || progress < 0 || progress > 100) {
    throw new Error('Enter a whole-number progress value from 0 to 100.');
  }
  return { title, deadline, nextStep, progress };
}
