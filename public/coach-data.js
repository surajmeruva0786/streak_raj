import { analysisMetrics, buildAnalysis } from './analysis.js';
import { dateKey, shiftDay, localInput, stepTotalId } from './model.js';
import { habitState, habitStats, weekday, weekdays } from './habits.js';

const round = value => value == null ? null : Math.round(value * 100) / 100;
const sum = values => round(values.reduce((a,b) => a + b, 0));
const mean = values => values.length ? round(sum(values) / values.length) : null;
const short = text => String(text ?? '').slice(0, 60);

function studyPatterns(days) {
  const sessions = days.flatMap(d => d.entries.filter(e => e.kind === 'study'));
  const subjects = new Map();
  const hours = Array(24).fill(0);
  for (const e of sessions) {
    const name = short(e.title);
    const item = subjects.get(name) || { name, minutes: 0 };
    item.minutes += e.seconds / 60;
    item.last = dateKey(e.at);
    subjects.set(name, item);
    hours[new Date(e.at).getHours()] += e.seconds / 60;
  }
  const study = days.filter(d => d.values.study != null);
  const group = rows => ({ days: rows.length, avgMinutes: mean(rows.map(d => d.values.study)) });
  return {
    sessions: sessions.length, avgSessionMinutes: mean(sessions.map(e => e.seconds / 60)),
    subjects: [...subjects.values()].sort((a,b) => b.minutes - a.minutes).slice(0,12)
      .map(s => ({ ...s, minutes: round(s.minutes) })),
    minutesByLogHour: hours.map(round),
    weekday: group(study.filter(d => weekday(d.day) % 6 !== 0)),
    weekend: group(study.filter(d => weekday(d.day) % 6 === 0)),
    byDay: Object.fromEntries(weekdays.map((name,i) => [name, group(study.filter(d => weekday(d.day) === i))])),
    // Compare only days on which both metrics were actually logged.
    withStepGoal: group(study.filter(d => d.metSteps === true)),
    belowStepGoal: group(study.filter(d => d.metSteps === false)),
  };
}

function habitSummary(habit, days, { today, checks, activity }) {
  const status = date => habitState(habit, date, today, checks, activity);
  const counts = { done: 0, missed: 0, due: 0 };
  const gaps = {}, missedDays = {};
  for (const { day } of days) {
    const state = status(day);
    if (Object.hasOwn(counts, state.status)) counts[state.status]++;
    if (state.status !== 'missed') continue;
    const name = weekdays[weekday(day)];
    missedDays[name] = (missedDays[name] || 0) + 1;
    if (state.movement) for (const [key, n] of Object.entries(state.movement)) {
      if (n < state.target[key]) gaps[key] = (gaps[key] || 0) + 1;
    }
    if (state.source === 'nutrition') {
      if (!state.foodLogged) gaps.unlogged = (gaps.unlogged || 0) + 1;
      else {
        if (!state.caloriesMet) gaps.calories = (gaps.calories || 0) + 1;
        if (!state.proteinMet) gaps.protein = (gaps.protein || 0) + 1;
      }
    }
  }
  const state = status(today);
  const { current, best } = habitStats(habit, today, checks, activity);
  return { name: short(habit.title), ...counts, gaps, missedDays, current, best,
    today: { status: state.status, source: state.source, target: state.target,
      logged: state.movement || (state.source === 'nutrition' ? [state.calories,state.protein] : round(state.amount)) } };
}

export function contextFor({ mode, data, end, range, habits, goal, preferences, now = Date.now() }) {
  const context = { now: localInput(now), selectedDate: end };
  const { style, length, objective, wake, sleep, hours, diet, allergies, budget, foods, personal } = preferences;
  if (mode === 'log') return context;
  if (mode === 'food') return { ...context, foods };
  context.preferences = { style, length, objective, wake, sleep, hours, personal };
  const broad = ['ask','brief','report','insights'].includes(mode);
  const overview = buildAnalysis(data.entries, data.goals, end, range);
  const { days } = overview;
  context.period = { start: days[0].day, end, days: range, loggedDays: overview.activeDays };
  if (mode === 'meals' || mode === 'ask') context.foodPreferences = { diet, allergies, budget, foods };
  const metrics = overview.metrics.filter(m => broad || mode === 'habits' ||
    (mode === 'meals' ? ['calories','protein','water'].includes(m.key)
      : mode === 'training' ? ['steps','pushUps','squats','sets','distance'].includes(m.key) : m.key === 'study'));
  context.metrics = Object.fromEntries(metrics.map(m => {
    const values = days.map(d => d.values[m.key]).filter(Number.isFinite);
    const last = days.at(-1).values[m.key];
    return [m.key, { unit: m.unit, selected: round(last), goal: m.target,
      remaining: m.target != null && last != null ? round(m.target - last) : null,
      total: values.length ? sum(values) : null, logged: m.logged, goalHits: m.hits, avg: round(m.average),
      previousAvg: round(m.previousAverage), previousLogged: m.previousLogged,
      previousTotal: m.previousLogged ? round(m.previousAverage * m.previousLogged) : null,
      avgChange: m.logged && m.previousLogged ? round(m.average - m.previousAverage) : null }];
  }));
  if (broad || mode === 'study') {
    context.study = studyPatterns(days.map(d => ({ ...d, metSteps: d.values.steps == null ? null : d.values.steps >= data.goals.steps })));
  }
  if (mode === 'ask') {
    context.selectedMeals = days.at(-1).entries.filter(e => e.kind === 'food' && e.litres == null)
      .slice(0,12).map(e => [short(e.title),e.calories,e.protein]);
    context.mealColumns = 'title,kcal,protein grams';
  }
  if (mode === 'training' || mode === 'ask') {
    context.recentExercises = days.flatMap(d => d.entries.filter(e => e.kind === 'training')
      .reverse().map(e => [d.day,short(e.title),e.mode,e.series?.slice(0,20) ?? {sets:e.sets,reps:e.reps,weight:e.weight,hold:e.hold},e.distance,e.minutes])).slice(-15).reverse();
    context.exerciseColumns = 'date,title,mode,sets or rounds (weight kg, hold seconds, effort /10),km,minutes';
  }
  if (broad || mode === 'habits') {
    context.habitDateIndia = habits.today;
    const all = data.habits.filter(h => !h.deleting).map(h => habitSummary(h, days, habits));
    context.habits = all.filter(h => h.today.status !== 'off' || h.done || h.missed)
      .sort((a,b) => Number(b.due) - Number(a.due) || b.missed - a.missed).slice(0,10);
    const priorDays = days.map(d => shiftDay(d.day,-range));
    const counts = dates => {
      let done = 0, missed = 0;
      for (const h of data.habits) {
        if (h.deleting) continue;
        for (const day of dates) {
          const { status } = habitState(h,day,habits.today,habits.checks,habits.activity);
          if (status === 'done') done++;
          if (status === 'missed') missed++;
        }
      }
      return { done, missed, percentExcludingPending: done + missed ? round(done * 100 / (done + missed)) : null };
    };
    context.habitCompletion = { selected:counts(days.map(d => d.day)), previous:counts(priorDays) };
  }
  if (broad || ['tasks','goal','study'].includes(mode)) {
    const goals = goal ? [goal] : [...data.personalGoals].sort((a,b) => a.deadline.localeCompare(b.deadline));
    context.goals = goals.filter(g => g.progress < 100).slice(0,8).map(g => ({
      name: short(g.title), deadline: g.deadline, percent: g.progress, next: short(g.nextStep),
      daysLeft: Math.round((Date.parse(g.deadline) - Date.parse(dateKey(now))) / 86400000),
    }));
    const goalDue = data.personalGoals.filter(g => g.deadline >= days[0].day && g.deadline <= end);
    context.goalsDueInPeriod = { count:goalDue.length, currentlyDone:goalDue.filter(g => g.progress === 100).length };
    const due = data.tasks.filter(t => t.due && dateKey(t.due) >= days[0].day && dateKey(t.due) <= end);
    context.tasksDueInPeriod = { count: due.length, currentlyDone: due.filter(t => t.done).length };
    context.openTaskCount = data.tasks.filter(t => !t.done).length;
    context.taskColumns = 'title,subject,due,reminder';
    context.openTasks = data.tasks.filter(t => !t.done).sort((a,b) => (a.due || Infinity) - (b.due || Infinity))
      .slice(0,16).map(t => [short(t.title), short(t.subject), localInput(t.due),localInput(t.remind)]);
  }
  if (['report','insights','ask','training'].includes(mode)) {
    context.dailyColumns = metrics.map(m => m.key);
    context.daily = days.map(d => metrics.map(m => round(d.values[m.key])));
  }
  // Bound the model input, retaining aggregate statistics for large accounts.
  for (const key of ['daily','recentExercises','openTasks','habits','goals']) {
    if (JSON.stringify(context).length <= 9900) break;
    context.partial = true;
    if (key === 'daily') delete context.daily;
    else if (context[key]) context[key] = context[key].slice(0,4);
  }
  return context;
}

// Only these fields can enter an approved write. Never accept a path, account or ID from AI.
export const fields = {
  study: ['title','minutes','at'], water: ['litres','at'], steps: ['steps','day'],
  food: ['title','calories','protein','at'], run: ['title','distance','minutes','at'],
  training: ['title','mode','sets','reps','weight','hold','at'],
  task: ['title','subject','due','remind'], goal: ['title','deadline','nextStep'],
};
function timestamp(text) {
  const at = Date.parse(text);
  if (!Number.isFinite(at) || localInput(at) !== text) throw new Error('Check the date and time.');
  return at;
}
export function reviewedWrites(rows, uid = () => crypto.randomUUID()) {
  if (!rows.length || rows.length > 10) throw new Error('Select between one and ten items.');
  const steps = new Set();
  return rows.map(row => {
    const kind = row.kind;
    if (!Object.hasOwn(fields, kind)) throw new Error('Unsupported record.');
    const text = key => String(row[key] ?? '').trim().slice(0,140);
    const n = (key, minimum = 0, integer = false) => {
      const value = Number(row[key]);
      if (!text(key) || !Number.isFinite(value) || value < minimum || value > 10000000 ||
        (integer && !Number.isSafeInteger(value))) throw new Error('Check ' + key + '.');
      return value;
    };
    const title = ({ water: 'Water', steps: 'Steps' })[kind] || text('title');
    if (!title) throw new Error('Enter a title.');
    const item = { id: uid(), title };
    if (kind === 'task') {
      return ['tasks', { ...item, subject: text('subject'), done: false,
        due: row.due ? timestamp(row.due) : null, remind: row.remind ? timestamp(row.remind) : null }];
    }
    if (kind === 'goal') {
      timestamp(row.deadline + 'T12:00');
      return ['personalGoals', { ...item, progress: 0, deadline: row.deadline, nextStep: text('nextStep') }];
    }
    const at = timestamp(kind === 'steps' ? row.day + 'T12:00' : row.at);
    const entry = { ...item, kind, at };
    if (kind === 'steps') {
      if (steps.has(row.day)) throw new Error('Keep only one step total per day.');
      steps.add(row.day);
      Object.assign(entry, { id: stepTotalId(row.day), steps: n('steps',0,true) });
    }
    if (kind === 'water') Object.assign(entry, { kind: 'food', litres: n('litres',0.001), calories: 0, protein: 0 });
    if (kind === 'food') Object.assign(entry, { calories: n('calories'), protein: n('protein') });
    if (kind === 'study') Object.assign(entry, { seconds: n('minutes',1,true) * 60, note: '' });
    if (kind === 'run') Object.assign(entry, { kind: 'training', mode: 'Run', distance: n('distance',0.01), minutes: n('minutes',1,true) });
    if (kind === 'training') {
      if (!['Gym','Quick set','Calisthenics'].includes(row.mode)) throw new Error('Choose a training type.');
      Object.assign(entry, { mode: row.mode, sets: n('sets',1,true), reps: n('reps',0,true), weight: n('weight'), hold: n('hold',0,true) });
      if (!entry.reps && !entry.hold) throw new Error('Enter reps or hold duration.');
    }
    return ['entries', entry];
  });
}

export function localSummary({ period, metrics, habitCompletion, tasksDueInPeriod, goalsDueInPeriod }) {
  const lines = [
    'From your logs · ' + period.start + ' to ' + period.end,
    'Activity logged on ' + period.loggedDays + ' of ' + period.days + ' days.',
  ];
  for (const { key, label, unit } of analysisMetrics) {
    const metric = metrics[key];
    if (!metric?.logged) continue;
    const average = ['calories','protein','water'].includes(key);
    const value = average ? metric.avg : metric.total;
    const coverage = metric.logged === 1 ? '1 logged day' : metric.logged + ' logged days';
    lines.push('• ' + label + ' · ' + value.toLocaleString('en-IN') + ' ' + unit +
      (average ? ' daily average' : ' total') + ' (' + coverage + ')');
  }
  const { done, missed } = habitCompletion.selected;
  if (done + missed) lines.push('• Habits · ' + done + ' completed, ' + missed + ' missed');
  for (const [name, due] of [['Tasks',tasksDueInPeriod],['Goals',goalsDueInPeriod]]) {
    if (due.count) lines.push('• ' + name + ' due · ' + due.currentlyDone + ' of ' + due.count + ' marked complete');
  }
  return lines.join('\n');
}
