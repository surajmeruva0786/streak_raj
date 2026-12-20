import { createAlerts } from './alerts.js';
import { workoutForm, progressView, describe, readSeries } from './training.js';
import { createCoach } from './coach.js';
import { analysisHabits, analysisMetrics, buildAnalysis } from './analysis.js';
import { focusGoal, goalDeadline, goalEncouragement, goalOrder, readGoal } from './goals.js';
import { icon } from './icons.js';
import { blank, dateKey, shiftDay, localInput, clock, elapsed, duration, totals, normalizeGoals, entryType, quickSets, entriesForDay, stepTotalId } from './model.js';
import { checkId, dayStart, everyDay, habitDay, habitState, habitStats, streakStatus, streakDeadline, indexHabitEntries, moveHabitDay, scheduleOn, sources, updateHabit, weekday, weekdays, streakMilestones, streakEncouragement, calorieAllowance, proteinShortfall } from './habits.js';
import { session } from './session.js';

const account = session;
const cloud = account.connection;

const root = document.querySelector('#app');
const editor = document.querySelector('#editor');
const toast = document.querySelector('#toast');
const pages = [
  ['today', 'Today'], ['goals', 'Goals'], ['habits', 'Habits'], ['study', 'Study'], ['training', 'Training'],
  ['food', 'Nutrition'], ['tasks', 'Tasks'], ['analysis', 'Analysis'], ['history', 'History'],
];
const foods = {
  'Protein oats · 100 g': [350, 26],
  'Plant protein shake · 1 serving': [140, 26],
};
const profileName = account.displayName;
let data = blank();
let page = 'today';
let day = dateKey();
let retryTimer;
let retryDelay = 10000;
let restartingNetwork = false;
let remote;
let syncError = '';
let syncStatus = 'Connecting to Firestore';
let workspaceVersion = 0;
let subscriptions = [];
let entrySubscription;
let toastTimer;
let formHandler;
let toastAction;
let savePending = false;
let lastToday = dateKey();
let lastHabitDay = habitDay();
let selectedHabit;
let selectedMonth;
let habitSyncError = '';
let linkedEntries = [];
let linkedSubscription;
let linkedRange;
let linkedLoading = false;
const loadedHabitCollections = new Set();
let goalsLoaded = false;
let goalSyncError = '';
let analysisRange = 7;
let analysisMetric = 'study';
let analysisDay;
let analysisReady = false;
let aiSyncFailed = false;
let entryWatchVersion = 0;
const coach = createCoach({
  snapshot: () => ({
    data, day, loadedDays: page === 'analysis' ? analysisRange*2 : page === 'training' ? 30 : 7, habits: habitContext(),
    ready: syncStatus === 'Firestore connected' && !syncError && !habitSyncError && !linkedLoading
      && !habitsWaiting() && goalsLoaded && (page !== 'analysis' || analysisReady),
  }),
  active: activeAccount, token: () => cloud.aiToken(account.email),
});

const escape = (value = '') => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
const uid = () => crypto.randomUUID();
const number = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(value);
const litres = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(value);
const fmtDate = (value, format) => new Intl.DateTimeFormat('en-IN', format).format(new Date(value));
const dayDate = (key) => key + 'T12:00:00';
const time = (at) => fmtDate(at, { hour: 'numeric', minute: '2-digit' });
const shortDate = (at) => fmtDate(at, { day: 'numeric', month: 'short' });
const dateLabel = (at) => fmtDate(at, { weekday: 'long', day: 'numeric', month: 'long' });
const action = (label, name, glyph, style = 'button', extra = '') =>
  '<button type="button" class="' + style + '" data-action="' + name + '" ' + extra + '>'
  + (glyph ? icon(glyph, 17) : '') + '<span>' + label + '</span></button>';
const iconButton = (label, name, glyph) =>
  '<button type="button" class="icon-button" data-action="' + name + '" aria-label="' + label + '" title="' + label + '">'
  + icon(glyph, 17) + '</button>';

function notify(message, callback, label = 'Undo') {
  clearTimeout(toastTimer);
  toastAction = callback;
  toast.innerHTML = escape(message) + (callback ? '<button type="button">' + label + '</button>' : '');
  toast.classList.add('visible');
  toastTimer = setTimeout(() => toast.classList.remove('visible'), callback ? 9000 : 4200);
}

toast.addEventListener('click', (event) => {
  if (event.target.closest('button') && toastAction) {
    const operation = toastAction;
    toastAction = null;
    toast.classList.remove('visible');
    safe(operation);
  }
});

function safe(operation) {
  Promise.resolve().then(operation).catch((error) => notify(error.message || 'Something went wrong. Please try again.'));
}

function showSyncError(error) {
  const code = error.code || '';
  if (code.includes('api-key-not-valid') || code === 'auth/invalid-api-key') {
    syncError = 'Firebase rejected this deployment’s API key. Check FIREBASE_API_KEY in Vercel and redeploy.';
  } else if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    syncError = 'Enable the Anonymous provider in Firebase Authentication, then retry.';
  } else if (code === 'permission-denied') {
    syncError = 'Firestore denied access. Check that the account rules are published and sign in again.';
  } else {
    syncError = error.message || 'Firebase could not connect.';
  }
  syncStatus = 'Could not connect to Firestore';
  if (['unavailable', 'deadline-exceeded', 'auth/network-request-failed'].includes(code)) scheduleReconnect();
  else resetReconnect();
  render();
}

function resetReconnect() {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  retryDelay = 10000;
}

function scheduleReconnect() {
  if (retryTimer !== undefined || globalThis.navigator?.onLine === false) return;
  retryTimer = setTimeout(async () => {
    retryTimer = undefined;
    if (globalThis.navigator?.onLine === false) return;
    retryDelay = Math.min(retryDelay * 2, 60000);
    syncStatus = 'Reconnecting to Firestore';
    render();
    await retrySync();
    if (syncStatus === 'Reconnecting to Firestore' || syncStatus === 'Waiting for Firestore') scheduleReconnect();
  }, retryDelay);
}

async function retrySync() {
  if (restartingNetwork || session !== account) return;
  restartingNetwork = true;
  try {
    await cloud.reconnect();
    if (!remote || syncError) startSync();
  } catch (error) {
    showSyncError(error);
  } finally {
    restartingNetwork = false;
  }
}

function watchEntries() {
  entrySubscription?.();
  if (!remote) return;
  const destination = remote;
  const analysis = page === 'analysis';
  const version = ++entryWatchVersion;
  if (analysis) analysisReady = false;
  syncStatus = 'Loading entries';
  const start = new Date(shiftDay(day, analysis ? 1 - analysisRange * 2 : page === 'training' ? -29 : -6) + 'T00:00:00').getTime();
  const end = new Date(shiftDay(day, 1) + 'T00:00:00').getTime();
  entrySubscription = remote.watchEntries(start, end, (entries, metadata) => {
    if (remote !== destination || version !== entryWatchVersion) return;
    if (analysis && !metadata.fromCache) analysisReady = true;
    syncStatus = metadata.hasPendingWrites ? 'Changes waiting to sync'
      : metadata.fromCache ? 'Waiting for Firestore' : 'Firestore connected';
    data.entries = entries;
    if (metadata.fromCache) scheduleReconnect();
    else resetReconnect();
    render();
  });
}

function activeAccount() {
  if (!remote || session !== account) throw new Error('Wait for your account to connect.');
  return remote;
}

async function put(type, item) {
  if (type === 'habitChecks' && !data.habits.some((habit) => habit.id === item.habitId && !habit.deleting)) {
    throw new Error('This habit is being deleted or has already been removed.');
  }
  return activeAccount().put(type, item);
}

function remove(type, id) {
  return activeAccount().remove(type, id);
}

function changeTimer(operation) {
  return activeAccount().timer(operation);
}

function startSync() {
  if (session !== account) return;
  subscriptions.forEach((unsubscribe) => unsubscribe());
  entrySubscription?.();
  linkedSubscription?.();
  linkedSubscription = undefined;
  linkedRange = undefined;
  linkedLoading = false;
  linkedEntries = [];
  loadedHabitCollections.clear();
  goalsLoaded = false;
  goalSyncError = '';
  habitSyncError = '';
  syncError = '';
  syncStatus = 'Connecting to Firestore';
  const version = ++workspaceVersion;
  const destination = cloud.forAccount(account.accountId, (error) => {
    if (version === workspaceVersion && session === account) showSyncError(error);
  });
  remote = destination;
  const onlyCurrent = (callback) => (value) => {
    if (remote === destination && session === account) callback(value);
  };
  watchEntries();
  subscriptions = [
    remote.watch('personalGoals', onlyCurrent((goals) => {
      data.personalGoals = goals;
      goalsLoaded = true;
      render();
    }), onlyCurrent((error) => {
      goalSyncError = error.code === 'permission-denied'
        ? 'Publish the updated Firestore rules to sync personal goals, then reload.'
        : 'Goal sync is temporarily unavailable.';
      render();
    })),
    remote.watch('tasks', onlyCurrent((tasks) => { data.tasks = tasks; render(); showDueReminders(); })),
    remote.watchValue('ai', onlyCurrent(value => { aiSyncFailed = false; coach.setPreferences(value); render(); }),
      onlyCurrent(() => { aiSyncFailed = true; coach.setPreferences({ enabled:'Off' }); render(); })),
    remote.watchValue('timer', onlyCurrent((value) => { data.timer = value ?? null; render(); })),
    remote.watchValue('goals', onlyCurrent((value) => { data.goals = normalizeGoals(value); render(); })),
    ...['habits', 'habitChecks'].map((type) => remote.watch(type, onlyCurrent((items) => {
      data[type] = items;
      loadedHabitCollections.add(type);
      if (type === 'habits') watchLinkedEntries();
      render();
    }), onlyCurrent(showHabitSyncError))),
  ];
  scheduleReconnect();
  render();
}

function showHabitSyncError(error) {
  habitSyncError = error.code === 'permission-denied'
    ? 'Publish the updated Firestore rules to sync habits, then reload this page.'
    : error.message || 'Habit sync is temporarily unavailable.';
  render();
}

function watchLinkedEntries() {
  if (!remote) return;
  const destination = remote;
  const dates = data.habits.filter((habit) => !habit.deleting).flatMap((habit) => habit.versions)
    .filter((version) => version.source !== 'manual').map((version) => version.from).sort();
  const today = habitDay();
  const first = dates[0];
  const range = first && first <= today ? first + '/' + today : '';
  if (range === linkedRange) return;
  linkedRange = range;
  linkedSubscription?.();
  linkedEntries = [];
  linkedLoading = Boolean(range);
  if (range) {
    linkedSubscription = remote.watchEntries(dayStart(first), dayStart(moveHabitDay(today, 1)), (entries) => {
      if (remote !== destination) return;
      linkedEntries = entries;
      linkedLoading = false;
      render();
    }, (error) => {
      if (remote !== destination) return;
      linkedLoading = false;
      showHabitSyncError(error);
    });
  }
}

function getEntries(key = day) {
  return entriesForDay(data.entries, key).sort((a, b) => b.at - a.at);
}

function tasksOrdered() {
  return [...data.tasks].sort((a, b) => Number(a.done) - Number(b.done)
    || (a.due ?? Infinity) - (b.due ?? Infinity) || a.title.localeCompare(b.title));
}

function sidebar() {
  const items = pages.map(([key, label]) =>
    '<button type="button" aria-label="' + label + '" data-action="page:' + key + '" class="nav-item ' + (page === key ? 'active' : '') + '"'
    + (page === key ? ' aria-current="page"' : '') + '>' + icon(key, 19) + '<span>' + label + '</span></button>');
  return '<aside class="sidebar"><a class="brand" href="#today"><span class="brand-mark">' + icon('logo', 19)
    + '</span><span>streakraj<span class="brand-period">.</span></span></a>'
    + '<nav aria-label="Main navigation">' + items.join('') + '</nav>'
    + '<div class="sidebar-bottom">'
    + action('Settings', 'page:settings', 'settings', 'nav-item' + (page === 'settings' ? ' active' : ''), 'aria-label="Settings"')
    + '<div class="profile"><div class="avatar">' + escape(profileName[0]) + '</div><div><strong>' + escape(profileName) + '</strong><small>'
    + (syncError ? 'Sync error' : syncStatus) + '</small></div></div></div></aside>';
}

function toolbar() {
  const today = day === dateKey();
  return '<header class="topbar"><span class="breadcrumb">Workspace <span>/</span> <strong>'
    + (pages.find(([key]) => key === page)?.[1] || 'Settings') + '</strong></span>'
    + '<div class="toolbar-actions">' + (['habits', 'goals'].includes(page) ? '' : '<div class="day-picker">'
    + iconButton('Previous day', 'date:prev', 'left') + action(today ? 'Today' : shortDate(dayDate(day)), 'date:today', 'calendar', 'date-current', 'title="Jump to today"')
    + (page === 'analysis' && today ? '<span class="icon-button" aria-hidden="true">' + icon('right', 17) + '</span>'
      : iconButton('Next day', 'date:next', 'right')) + '</div>')
    + coach.launcher()
    + action('Quick add', 'add', 'plus', 'button primary quick-add', 'aria-label="Quick add"')
    + action('Sign out', 'account:sign-out', null) + '</div></header>';
}

function focusCard() {
  const timer = data.timer;
  const buttons = timer
    ? action(timer.runningSince ? 'Pause' : 'Resume', 'timer:pause', timer.runningSince ? 'pause' : 'play', 'button focus-button')
      + action('Finish', 'timer:finish', 'check', 'button focus-secondary')
    : action('Start study', 'timer:start', 'play', 'button focus-button');
  return '<section class="focus panel"><div class="focus-orbit"></div><div class="focus-content">'
    + '<div class="focus-label">' + icon('clock', 17) + ' Focus timer' + (timer ? '<span class="live-indicator"></span>' : '') + '</div>'
    + '<div class="timer" id="timer-display">' + clock(elapsed(timer)) + '</div>'
    + '<div class="focus-caption">' + (timer ? escape(timer.title) + (timer.note ? ' · ' + escape(timer.note) : '') : 'Start a session when you sit down to study.') + '</div>'
    + '<div class="focus-actions">' + buttons + '</div></div></section>';
}

function quickCard() {
  const options = [
    [quickSets.push.title, 'Log ' + quickSets.push.reps + ' reps', 'quick:push', 'training', 'lilac'],
    [quickSets.squat.title, 'Log ' + quickSets.squat.reps + ' reps', 'quick:squat', 'training', 'mint'],
    ['Add food', 'Log a meal', 'entry:food', 'food', 'peach'],
    ['Add task', 'Set a deadline', 'task:new', 'tasks', 'blue'],
    ['Add water', 'Log litres', 'entry:water', 'water', 'aqua'],
    ['Update steps', 'Set daily total', 'entry:steps', 'steps', 'mint'],
  ];
  return '<section class="panel quick"><h2>Quick log</h2><div class="quick-grid">'
    + options.map(([label, sub, callback, glyph, color]) =>
      '<button type="button" class="quick-tile" data-action="' + callback + '"><span class="small-icon ' + color
      + '">' + icon(glyph, 17) + '</span><span><strong>' + label + '</strong><small>' + sub + '</small></span></button>').join('')
    + '</div></section>';
}

function metrics(entries) {
  const sum = totals(entries);
  const minutes = Math.floor(sum.seconds / 60);
  const values = [
    ['Study time', duration(minutes), 'Goal ' + duration(data.goals.minutes), minutes / data.goals.minutes, 'clock', 'lilac'],
    ['Calories', number(sum.calories) + ' <em>kcal</em>', 'Goal ' + number(data.goals.calories) + ' kcal', sum.calories / data.goals.calories, 'fire', 'peach'],
    ['Protein', number(sum.protein) + ' <em>g</em>', 'Goal ' + number(data.goals.protein) + ' g', sum.protein / data.goals.protein, 'protein', 'blue'],
    ['Water', litres(sum.water) + ' <em>L</em>', 'Goal ' + litres(data.goals.water) + ' L', sum.water / data.goals.water, 'water', 'aqua'],
    ['Push-ups', number(sum.pushUps) + ' <em>reps</em>', 'Goal ' + number(data.goals.pushUps), sum.pushUps / data.goals.pushUps, 'training', 'lilac'],
    ['Squats', number(sum.squats) + ' <em>reps</em>', 'Goal ' + number(data.goals.squats), sum.squats / data.goals.squats, 'training', 'mint'],
    ['Steps', number(sum.steps), 'Goal ' + number(data.goals.steps), sum.steps / data.goals.steps, 'steps', 'mint'],
  ];
  return '<section class="metric-grid" aria-label="Day summary">' + values.map(([label, amount, sub, progress, glyph, color]) =>
    '<article class="panel metric ' + color + '"><div class="metric-label"><span class="small-icon ' + color + '">'
    + icon(glyph, 17) + '</span>' + label + '</div><div class="metric-value">' + amount + '</div><div class="metric-sub">'
    + sub + '</div>' + (progress === null ? '<div class="metric-line"></div>' : '<progress aria-label="' + label + ' goal progress" max="1" value="' + Math.min(progress, 1) + '"></progress>') + '</article>'
  ).join('') + '</section>';
}

function summary(entry) {
  if (entry.kind === 'steps') return number(entry.steps) + (entry.steps === 1 ? ' step' : ' steps');
  if (entry.kind === 'study') return duration(Math.floor(entry.seconds / 60)) + (entry.note ? ' · ' + entry.note : '');
  if (entryType(entry) === 'water') return litres(entry.litres) + ' L';
  if (entry.kind === 'food') return number(entry.calories) + ' kcal · ' + number(entry.protein) + ' g protein';
  if (entry.mode === 'Run') return number(entry.distance) + ' km · ' + duration(entry.minutes) + (entry.note ? ' · ' + entry.note : '');
  if (entry.series) return [entry.mode, ...entry.series.map(describe), entry.note].filter(Boolean).join(' · ');
  if (entry.hold) return entry.sets + ' × ' + entry.hold + ' sec hold · ' + entry.mode;
  return entry.sets + ' × ' + entry.reps + ' reps' + (entry.weight ? ' · ' + number(entry.weight) + ' kg' : '') + ' · ' + entry.mode;
}

function entryRows(entries) {
  if (!entries.length) return '<p class="empty">No entries logged for this day.</p>';
  const colors = { study: 'lilac', food: 'peach', training: 'mint', water: 'aqua', steps: 'mint' };
  return '<ul class="rows">' + entries.map((entry) =>
    '<li><span class="small-icon ' + colors[entryType(entry)] + '">' + icon(entryType(entry), 17) + '</span>'
    + '<button type="button" class="row-title" data-action="edit:' + escape(entry.id) + '"><strong>' + escape(entry.title)
    + '</strong><small>' + escape(summary(entry)) + '</small></button>'
    + (entry.kind === 'steps' ? '' : '<span class="row-time">' + time(entry.at) + '</span>') + iconButton('Edit ' + escape(entry.title), 'edit:' + escape(entry.id), 'edit') + '</li>').join('') + '</ul>';
}

function taskRows(tasks) {
  if (!tasks.length) return '<p class="empty">No tasks to show.</p>';
  return '<ul class="rows task-rows">' + tasks.map((task) =>
    '<li class="' + (task.done ? 'done' : '') + '"><button type="button" class="checkbox" aria-label="'
    + (task.done ? 'Reopen ' : 'Complete ') + escape(task.title) + '" data-action="check:' + escape(task.id) + '">'
    + (task.done ? icon('check', 13) : '') + '</button>'
    + '<button type="button" class="row-title" data-action="task:' + escape(task.id) + '"><strong>' + escape(task.title) + '</strong><small>'
    + escape([task.subject, task.due ? time(task.due) : 'No deadline',
      !task.done && task.remind ? 'Reminder ' + shortDate(task.remind) + ' ' + time(task.remind) : ''].filter(Boolean).join(' · ')) + '</small></button>'
    + (task.due ? '<span class="due ' + (!task.done && dateKey(task.due) <= dateKey() ? 'urgent' : '') + '">'
      + (dateKey(task.due) === dateKey() ? 'Today' : shortDate(task.due)) + '</span>' : '')
    + '</li>').join('') + '</ul>';
}

function chart() {
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));
  const minutes = days.map((key) => Math.floor(totals(getEntries(key)).seconds / 60));
  const max = Math.max(data.goals.minutes, ...minutes);
  const sum = minutes.reduce((total, amount) => total + amount, 0);
  return '<section class="panel chart"><div class="panel-title"><h2>Study this week</h2><strong>' + duration(sum)
    + '</strong></div><div class="chart-bars">' + days.map((key, index) =>
    '<button type="button" data-action="pick:' + key + '" aria-label="' + dateLabel(dayDate(key)) + ', ' + duration(minutes[index])
    + '" title="' + duration(minutes[index]) + '"><span class="bar-track"><span class="bar ' + (key === day ? 'selected' : '')
    + '" style="height:' + (minutes[index] / max * 100) + '%"></span></span><small>'
    + fmtDate(dayDate(key), { weekday: 'short' }) + '</small></button>').join('') + '</div></section>';
}

function panel(title, body, control = '') {
  return '<section class="panel detail"><div class="panel-title"><h2>' + title + '</h2>' + control + '</div>' + body + '</section>';
}

function goalCard(goal, today, compact = false) {
  const deadline = goalDeadline(goal, today);
  const date = Number.isFinite(dayStart(goal.deadline))
    ? fmtDate(dayDate(goal.deadline), { day: 'numeric', month: 'short', year: 'numeric' }) : goal.deadline;
  return '<article class="goal-card' + (compact ? ' compact' : '') + '"><div class="goal-heading"><div>'
    + '<h3>' + escape(goal.title) + '</h3><p>Deadline <time datetime="' + escape(goal.deadline) + '">' + escape(date) + '</time></p></div>'
    + '<span class="goal-tag ' + deadline.tone + '">' + deadline.label + '</span></div>'
    + '<div class="goal-progress"><progress value="' + goal.progress + '" max="100" aria-label="Goal progress"></progress>'
    + '<strong>' + goal.progress + '%</strong></div>'
    + (goal.nextStep && goal.progress < 100 ? '<p class="goal-step"><strong>Next step</strong> ' + escape(goal.nextStep) + '</p>' : '')
    + (compact ? '<p class="goal-encouragement">' + goalEncouragement(goal, today) + '</p>' : '')
    + '<div class="goal-actions">' + action('Edit progress', 'goal:edit:' + goal.id, 'edit', 'button')
    + (compact ? '' : action('Delete', 'goal:delete:' + goal.id, null, 'text-button'))
    + (goal.progress < 100 && !compact ? action('Mark complete', 'goal:complete:' + goal.id, 'check', 'button primary') : '')
    + '</div></article>';
}

function goalsPanel(compact = false) {
  const today = habitDay();
  const title = compact ? 'Goal for today' : 'Your goals';
  if (goalSyncError || !goalsLoaded) {
    return panel(title, '<p class="empty">' + escape(goalSyncError || 'Loading goals…') + '</p>');
  }
  const create = action('New goal', 'goal:new', 'plus', 'button primary');
  const focus = focusGoal(data.personalGoals, today);
  if (compact && focus) {
    return panel(title, goalCard(focus, today, true), action('All goals', 'page:goals', 'arrow', 'text-button'));
  }
  if (!focus && (compact || !data.personalGoals.length)) {
    return panel(title, '<p class="empty">' + (data.personalGoals.length
      ? 'You’ve completed every goal on your list. What would you like to work toward next?'
      : 'Set a deadline and give yourself a first step.') + '</p>', create);
  }
  const groups = [
    ['In progress', data.personalGoals.filter((goal) => goal.progress < 100)],
    ['Completed', data.personalGoals.filter((goal) => goal.progress === 100)],
  ];
  return panel(title, groups.filter(([, goals]) => goals.length).map(([label, goals]) =>
    '<div class="goal-group"><h3>' + label + '</h3><div class="goal-grid">'
    + goalOrder(goals).map((goal) => goalCard(goal, today)).join('') + '</div></div>').join(''), create);
}

function streakCard(habit, context, stats, state, compact = false) {
  const { today, checks, activity } = context;
  const next = streakMilestones.find((milestone) => milestone > stats.current);
  const labels = { off: 'Off day', due: 'Due', done: 'Done', missed: 'Missed' };
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = moveHabitDay(today, index - 6);
    const { status } = habitState(habit, date, today, checks, activity);
    return '<li class="' + status + (date === today ? ' current' : '') + '" aria-label="' + date + ', ' + labels[status] + '">'
      + '<span>' + weekdays[weekday(date)] + '</span><b aria-hidden="true">'
      + (status === 'done' ? icon('check', 14) : status === 'missed' ? '×' : '·') + '</b></li>';
  });
  let encouragement = streakEncouragement(stats.current, state.status);
  if (state.source === 'calories' && state.foodLogged) {
    if (state.status === 'done' && !streakMilestones.includes(stats.current)) {
      encouragement = 'You’re within your calorie limit so far. The streak updates as you log meals.';
    }
    if (state.status === 'due') encouragement = 'Today’s calories are over the allowed limit. Your next scheduled day is a fresh start.';
  }
  if (state.source === 'nutrition' && state.status === 'due' && state.foodLogged && !state.caloriesMet) {
    encouragement = 'Today’s calories are over the allowed limit. Your next scheduled day is a fresh start.';
  }
  if (state.source === 'movement' && state.status === 'due') {
    encouragement = 'Check your progress below and pick one target to work on next.';
  }
  if (state.source === 'steps' && state.status === 'due') {
    encouragement = 'Update today’s step total to see how close you are to your target.';
  }
  if ((state.source === 'protein' || (state.source === 'nutrition' && (!state.foodLogged || state.caloriesMet))) && state.status === 'due') {
    encouragement = 'Log your meals to see how close you are to your protein target.';
  }
  return '<div class="streak-card' + (stats.current ? ' lit' : '') + '"><div class="streak-heading">'
    + '<span class="streak-flame">' + icon('fire', 30) + '</span><div>'
    + (compact ? '<strong class="streak-habit">' + escape(habit.title) + '</strong>' : '')
    + '<strong class="streak-count">' + stats.current + '</strong> <span>scheduled day' + (stats.current === 1 ? '' : 's') + ' in a row</span>'
    + '</div></div><p>' + encouragement + '</p>'
    + '<ol class="streak-week" aria-label="Last seven days">' + week.join('') + '</ol>'
    + (next ? '<p class="streak-next">' + (next - stats.current) + ' to your ' + next + '-day milestone</p>' : '')
    + '</div>';
}

function habitRows(context) {
  const { today, checks, activity } = context;
  return data.habits.map(habit => {
    const loading = linkedLoading && habit.versions.some(v => v.source !== 'manual');
    const state = habitState(habit, today, today, checks, activity);
    const stats = loading ? null : habitStats(habit, today, checks, activity);
    const status = loading ? 'loading' : streakStatus(habit, state, stats.current);
    return { habit, state, stats, status };
  });
}

function streakBadge({ habit, state, stats, status }) {
  if (habit.deleting) return '';
  if (!stats) return '<span class="streak-badge">Loading…</span>';
  const label = status === 'risk' ? 'At risk' : status === 'earned'
    ? (state.source === 'manual' ? 'Done' : 'On track')
    : status === 'start' ? 'Start today' : habit.archivedOn ? 'Archived' : 'Rest day';
  const count = stats.current + (stats.current === 1 ? ' day' : ' days');
  return '<span class="streak-badge ' + status + '"><b>' + icon('fire', 15) + count
    + '</b><span>' + label + '</span></span>';
}

function streakWarning(rows) {
  const count = rows.filter(row => row.status === 'risk').length;
  if (!count) return '';
  const { urgent, left } = streakDeadline();
  return '<div class="streak-warning' + (urgent ? ' urgent' : '') + '"><strong>' + count
    + (count === 1 ? ' streak' : ' streaks') + ' at risk</strong><span><b data-streak-time>'
    + left + '</b> until midnight IST</span></div>';
}

function todayStreaks(context, rows) {
  if (habitSyncError || habitsWaiting()) return '';
  const streaks = rows.filter(({ habit, stats }) => !habit.archivedOn && !habit.deleting && stats);
  const rank = ({ state, stats, status }) => status === 'risk' ? 0
    : state.status === 'done' && streakMilestones.includes(stats.current) ? 1 : state.status === 'off' ? 3 : 2;
  streaks.sort((a, b) => rank(a) - rank(b) || b.stats.current - a.stats.current);
  const first = streaks[0];
  if (!first) return '';
  return panel('Habit streak', streakCard(first.habit, context, first.stats, first.state, true),
    action('View habit', 'habit:view:' + first.habit.id, 'arrow', 'text-button'));
}

function habitContext() {
  return {
    today: habitDay(),
    checks: new Set(data.habitChecks.map(({ id }) => id)),
    activity: indexHabitEntries(remote ? linkedEntries : data.entries),
  };
}

function habitsWaiting() {
  return Boolean(remote && loadedHabitCollections.size < 2);
}

function habitProgress(state) {
  if (state.source === 'manual') return state.status === 'done' ? 'Done' : 'Ready to check in';
  if (linkedLoading) return 'Loading linked logs…';
  if (state.source === 'study') return duration(Math.floor(state.amount)) + ' / ' + duration(state.target);
  if (state.source === 'movement') return [
    ['steps', 'steps'], ['pushUps', 'push-ups'], ['squats', 'squats'],
  ].map(([key, label]) => number(state.movement[key]) + ' / ' + number(state.target[key]) + ' ' + label).join(' · ');
  if (state.source === 'steps') return number(state.amount) + ' / ' + number(state.target) + ' steps';
  if (state.source === 'water') return litres(state.amount) + ' / ' + litres(state.target) + ' L';
  if (state.source === 'nutrition') return state.foodLogged
    ? number(state.calories) + ' / ' + number(state.target.calories + calorieAllowance) + ' kcal limit · '
      + number(state.protein) + ' / ' + number(state.target.protein) + ' g protein goal' : 'Log a meal to track calories and protein';
  if (state.source === 'calories') return state.foodLogged
    ? number(state.amount) + ' kcal · Limit ' + number(state.target + calorieAllowance) + ' kcal' : 'Log a meal to track calories';
  if (state.source === 'protein') return state.foodLogged
    ? number(state.amount) + ' g · Goal ' + number(state.target) + ' g' : 'Log a meal to track protein';
  return state.status === 'done' ? 'Gym session logged' : 'Log a gym session';
}

function habitToggle(habit, onDay, state) {
  if (state.source !== 'manual') return state.status === 'done' && !linkedLoading
    ? '<span class="habit-done">' + icon('check', 16) + (['calories', 'nutrition'].includes(state.source) ? ' On track' : ' Done') + '</span>' : '';
  const done = state.status === 'done';
  return action(done ? 'Undo' : 'Done', 'habit-check:' + habit.id + ':' + onDay,
    done ? null : 'check', done ? 'text-button' : 'button primary',
    'aria-label="' + (done ? 'Undo ' : 'Complete ') + escape(habit.title) + '"');
}

function todayHabits({ today }, rows) {
  const link = action('All habits', 'page:habits', 'arrow', 'text-button');
  if (habitSyncError || habitsWaiting()) {
    return panel('Habits today', '<p class="empty">' + escape(habitSyncError || 'Loading habits…') + '</p>', link);
  }
  const due = rows.filter(({ habit, state }) => !habit.archivedOn && !habit.deleting && state.status !== 'off')
    .sort((a, b) => Number(b.status === 'risk') - Number(a.status === 'risk')
      || Number(a.state.status === 'done') - Number(b.state.status === 'done'));
  if (!due.length) {
    const active = data.habits.some((habit) => !habit.archivedOn && !habit.deleting);
    return panel('Habits today', '<p class="empty">' + (active ? 'No habits scheduled today.' : 'Create a habit to start a streak.') + '</p>',
      active ? link : action('New habit', 'habit:new', 'plus', 'button primary'));
  }
  return panel('Habits today', streakWarning(due) + '<ul class="rows habit-rows">' + due.map(row => {
    const { habit, state } = row;
    return '<li><button type="button" class="row-title habit-row" data-action="habit:view:' + habit.id + '">'
      + '<span><strong>' + escape(habit.title) + '</strong><small>' + escape(habitProgress(state)) + '</small></span>'
      + streakBadge(row) + '</button>' + (state.source === 'manual' ? habitToggle(habit, today, state) : '') + '</li>';
  }).join('') + '</ul>', link);
}

const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function habitCalendar(habit, { today, checks, activity }) {
  const month = selectedMonth || today.slice(0, 7);
  const first = month + '-01';
  const next = moveHabitDay(moveHabitDay(first, 32).slice(0, 7) + '-01', -1);
  const pad = (weekday(first) + 6) % 7;
  const days = Number(next.slice(8));
  const labels = { off: 'Off day', future: 'Scheduled', done: 'Done', due: 'Due', missed: 'Missed' };
  const cells = Array.from({ length: days }, (_, index) => {
    const date = moveHabitDay(first, index);
    const state = habitState(habit, date, today, checks, activity);
    const waiting = linkedLoading && state.source && state.source !== 'manual' && date <= today;
    const status = waiting ? 'future' : state.status;
    const label = date + ', ' + (waiting ? 'Loading linked logs' : labels[status]);
    const mark = state.source === 'manual' && date <= today && status !== 'off';
    const css = 'habit-day ' + status;
    return mark ? '<button type="button" class="' + css + '" data-action="habit-check:' + habit.id + ':' + date
      + '" title="' + label + '" aria-label="' + label + ', click to ' + (status === 'done' ? 'undo' : 'mark done') + '">'
      + (index + 1) + '</button>' : '<span class="' + css + '" title="' + label + '" aria-label="' + label + '">' + (index + 1) + '</span>';
  });
  return '<div class="habit-calendar"><div class="habit-month">'
    + action('Previous month', 'habit-month:prev', 'left', 'button', 'aria-label="Previous month" '
      + (month <= habit.versions[0].from.slice(0, 7) ? 'disabled' : ''))
    + '<strong>' + monthFormat.format(new Date(first + 'T00:00:00Z')) + '</strong>'
    + action('Next month', 'habit-month:next', 'right', 'button', 'aria-label="Next month" '
      + (month >= today.slice(0, 7) ? 'disabled' : ''))
    + '</div><div class="habit-days">' + [...weekdays.slice(1), weekdays[0]].map((label) => '<small>' + label + '</small>').join('')
    + '<span aria-hidden="true"></span>'.repeat(pad) + cells.join('') + '</div>'
    + '<p class="habit-key"><span class="habit-done">Done</span><span class="habit-missed">Missed</span><span>Off day</span></p></div>';
}

function habitsPage() {
  const create = action('New habit', 'habit:new', 'plus', 'button primary');
  if (habitSyncError || habitsWaiting()) {
    return panel('Your habits', '<p class="empty">' + escape(habitSyncError || 'Loading habits…') + '</p>');
  }
  const habits = [...data.habits].sort((a, b) => Number(Boolean(a.archivedOn)) - Number(Boolean(b.archivedOn))
    || a.title.localeCompare(b.title));
  if (!habits.length) return panel('Your habits', '<p class="empty">Create a habit to start tracking your streak.</p>', create);
  const context = habitContext();
  const { today } = context;
  const rows = new Map(habitRows(context).map(row => [row.habit.id, row]));
  const habit = habits.find((item) => item.id === selectedHabit) || habits[0];
  const deleteButton = action(habit.deleting ? 'Finish deleting' : 'Delete habit', 'habit:delete:' + habit.id, null, 'button danger');
  const { state, stats } = rows.get(habit.id);
  const loading = !stats;
  const schedule = scheduleOn(habit, habit.archivedOn || today);
  const pending = habit.versions.at(-1).from > today && !habit.archivedOn;
  return '<div class="detail-grid habit-layout">' + panel('Your habits', streakWarning([...rows.values()]) + '<ul class="rows habit-rows">' + habits.map((item) => {
    const row = rows.get(item.id);
    const current = row.state;
    const note = item.deleting ? 'Deletion pending' : item.archivedOn ? 'Archived' : current.status === 'off' ? 'Off today' : habitProgress(current);
    return '<li><button type="button" class="row-title habit-row habit-picker" data-action="habit:view:' + item.id
      + '" aria-pressed="' + (item.id === habit.id) + '"><span><strong>' + escape(item.title)
      + '</strong><small>' + escape(note) + '</small></span>' + streakBadge(row) + '</button></li>';
  }).join('') + '</ul>', create) + panel(escape(habit.title),
    habit.deleting ? '<p class="empty">Finish deleting this habit and its check-ins.</p>' + deleteButton
      : '<div class="habit-details"><p>' + (sources[schedule.source] ?? (schedule.source === 'calories' ? 'Calories logged' : 'Protein logged')) + ' · '
    + (schedule.days.length === 7 ? 'Daily' : schedule.days.map((day) => weekdays[day]).join(', '))
    + (pending ? ' · Changes start tomorrow' : '') + '</p>'
    + (!loading && !habit.archivedOn ? streakCard(habit, context, stats, state) : '')
    + '<dl class="habit-stats">' + [['Best streak', stats?.best], ['Completed days', stats?.completed]]
      .map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + (loading ? '…' : value) + '</dd></div>').join('') + '</dl>'
    + (habit.archivedOn ? '<p>Archived</p>' : state.status === 'off' ? '<p>Off today</p>'
      : '<div class="habit-current"><span>' + escape(habitProgress(state)) + '</span>' + habitToggle(habit, today, state) + '</div>')
    + habitCalendar(habit, context)
    + '<div class="habit-actions">'
    + (habit.archivedOn ? '' : action('Archive habit', 'habit:archive:' + habit.id, null, 'text-button'))
    + deleteButton + '</div></div>',
    habit.archivedOn || habit.deleting ? '' : action('Edit habit', 'habit:edit:' + habit.id, 'edit', 'text-button')) + '</div>';
}

function todayPage(entries) {
  const context = habitContext();
  const rows = habitSyncError || habitsWaiting() ? [] : habitRows(context);
  return '<div class="hero-grid">' + focusCard() + quickCard() + '</div>' + metrics(entries)
    + '<div class="detail-grid daily-motivation">' + goalsPanel(true) + todayStreaks(context, rows) + '</div>'
    + '<div class="detail-grid"><div class="detail-stack">' + todayHabits(context, rows) + panel('Activity log', entryRows(entries.slice(0, 6)),
      action('View history', 'page:history', 'arrow', 'text-button')) + '</div>'
    + '<div class="detail-stack">' + panel('Upcoming tasks', taskRows(tasksOrdered().filter((task) => !task.done).slice(0, 3)),
      action('View all', 'page:tasks', 'arrow', 'text-button')) + chart() + '</div></div>';
}

function analysisValue(metric, value) {
  if (!Number.isFinite(value)) return '—';
  return metric.key === 'study' ? duration(Math.round(value)) : number(value) + ' ' + metric.unit;
}

function analysisChart(metric, days, selected) {
  const values = days.map(({ values }) => values[metric.key]);
  const max = Math.max(1, metric.target ?? 0, ...values.filter(Number.isFinite)) * 1.08;
  const plot = '<div class="analysis-plot ' + metric.color + '">'
    + (metric.target === null ? '' : '<span class="analysis-target" aria-hidden="true" style="bottom:'
      + (metric.target / max * 100) + '%"></span>')
    + days.map(({ day: date }, index) => {
      const amount = values[index];
      const recorded = Number.isFinite(amount);
      const label = shortDate(dayDate(date)) + ' · ' + (recorded ? analysisValue(metric, amount) : 'No log');
      return '<button type="button" data-action="analysis:day:' + date + '" aria-pressed="' + (date === selected.day)
        + '" aria-label="' + escape(label) + '" title="' + escape(label) + '" class="' + (recorded ? 'recorded' : 'unlogged') + '">'
        + '<span style="height:' + (recorded ? Math.max(2, amount / max * 100) : 0) + '%"></span></button>';
    }).join('') + '</div>';
  const rangeText = shortDate(dayDate(days[0].day)) + ' – ' + shortDate(dayDate(days.at(-1).day));
  return panel(metric.label + ' by day', '<div class="analysis-legend"><span>' + rangeText + '</span>'
    + (metric.target === null ? '' : '<span><i></i> Daily goal ' + analysisValue(metric, metric.target) + '</span>') + '</div>'
    + '<div class="analysis-scroll"><div class="analysis-chart-inner" style="--days:' + days.length + '">'
    + plot + '<div class="analysis-axis">' + [days[0], days[Math.floor(days.length / 2)], days.at(-1)].map(({ day: date }) =>
      '<span>' + shortDate(dayDate(date)) + '</span>').join('') + '</div></div></div>'
    + '<p class="analysis-selection"><strong>' + escape(dateLabel(dayDate(selected.day))) + '</strong> · '
    + (selected.values[metric.key] === null ? 'No log' : analysisValue(metric, selected.values[metric.key])) + '</p>');
}

function analysisCards(metrics) {
  return '<div class="analysis-metrics" aria-label="Choose a metric">' + metrics.map((metric) => {
    const difference = metric.average === null || metric.previousAverage === null ? null : metric.average - metric.previousAverage;
    const change = difference === null ? 'Previous period has no comparable average'
      : Math.abs(difference) < 0.05 ? 'Same as previous period'
        : (difference > 0 ? '+' : '−') + analysisValue(metric, Math.abs(difference)) + ' vs previous period';
    return '<button type="button" class="analysis-metric ' + metric.color + '" data-action="analysis:metric:' + metric.key
      + '" aria-pressed="' + (analysisMetric === metric.key) + '"><span>' + metric.label + '</span>'
      + '<strong>' + analysisValue(metric, metric.average) + '</strong>'
      + '<small>' + (metric.average === null ? 'No logs in this period' : change) + '</small>'
      + '<small>' + metric.logged + ' logged day' + (metric.logged === 1 ? '' : 's')
      + (metric.hits === null ? '' : ' · ' + metric.hits + ' on goal') + '</small></button>';
  }).join('') + '</div>';
}

function analysisHighlights(overview) {
  const { days, activeDays, previousActiveDays, metrics } = overview;
  const notes = [activeDays + ' of ' + days.length + ' days logged, compared with '
    + previousActiveDays + ' in the previous period.'];
  const candidates = metrics.filter((metric) => metric.target !== null && metric.logged > 0)
    .sort((a, b) => a.hits / a.logged - b.hits / b.logged || b.logged - a.logged);
  const weakest = candidates[0];
  const strongest = candidates.at(-1);
  if (weakest && weakest.hits < weakest.logged) {
    notes.push('Focus on ' + weakest.label.toLowerCase() + '. You met the goal on ' + weakest.hits + ' of '
      + weakest.logged + ' logged days.');
  }
  if (strongest?.hits && strongest !== weakest) {
    notes.push(strongest.label + ' was your most consistent goal across logged days (' + strongest.hits + '/'
      + strongest.logged + ').');
  }
  const subjects = new Map();
  for (const { entries } of days) {
    for (const entry of entries) {
      if (entry.kind === 'study') subjects.set(entry.title, (subjects.get(entry.title) ?? 0) + entry.seconds);
    }
  }
  const best = [...subjects].sort((a, b) => b[1] - a[1]).slice(0, 4);
  return panel('What stands out', '<ul class="analysis-notes">' + notes.map((line) => '<li>' + escape(line) + '</li>').join('')
    + '</ul>' + (best.length ? '<h3 class="analysis-subheading">Most studied subjects</h3>'
      + breakdown(new Map(best), (seconds) => duration(Math.floor(seconds / 60))) : ''));
}

function analysisHabitsPanel(days) {
  if (habitSyncError || habitsWaiting()) return panel('Habit consistency', '<p class="empty">'
    + escape(habitSyncError || 'Loading habits…') + '</p>');
  const results = analysisHabits(data.habits, data.habitChecks, data.entries, days, habitDay());
  return panel('Habit consistency', results.length ? '<ul class="analysis-checks">' + results.map(({ habit, done, pending, total }) =>
    '<li><div><strong>' + escape(habit.title) + '</strong><span>' + done + ' / ' + total + ' complete'
    + (pending ? ' · ' + pending + ' still due' : '') + '</span></div><progress aria-label="' + escape(habit.title)
    + ' completion" value="' + done + '" max="' + total + '"></progress></li>').join('') + '</ul>'
    : '<p class="empty">No scheduled habits in this period.</p>', action('Habits', 'page:habits', 'arrow', 'text-button'));
}

function analysisPlanning(days) {
  const first = days[0].day;
  const last = days.at(-1).day;
  const due = data.tasks.filter((item) => item.due && dateKey(item.due) >= first && dateKey(item.due) <= last);
  const goals = data.personalGoals.filter((item) => item.deadline >= first && item.deadline <= last);
  const done = due.filter((item) => item.done).length;
  const closed = goals.filter((item) => item.progress === 100).length;
  return panel('Deadlines in this period', '<dl class="analysis-deadlines">'
    + '<div><dt>Tasks marked done</dt><dd>' + done + ' / ' + due.length + '</dd></div>'
    + (goalSyncError || !goalsLoaded ? '<div><dt>Personal goals</dt><dd>' + escape(goalSyncError || 'Loading…') + '</dd></div>'
      : '<div><dt>Goals completed</dt><dd>' + closed + ' / ' + goals.length + '</dd></div>')
    + '</dl>' + '<p class="analysis-help">Based on deadlines in this range and current completion status.</p>');
}

function analysisPage() {
  const controls = '<div class="analysis-period" aria-label="Date range">'
    + [7, 30].map((range) => action(range + ' days', 'analysis:range:' + range, null,
      'button' + (analysisRange === range ? ' primary' : ''), 'aria-pressed="' + (analysisRange === range) + '"')).join('') + '</div>';
  if (!analysisReady) return panel('Activity trends', '<p class="empty">'
    + (syncError ? 'Could not load this period. Retry from Settings.' : 'Loading activity for this period…') + '</p>', controls);
  const overview = buildAnalysis(data.entries, data.goals, day, analysisRange);
  const selected = overview.days.find((item) => item.day === analysisDay) ?? overview.days.at(-1);
  const metric = overview.metrics.find(({ key }) => key === analysisMetric);
  return '<div class="analysis-layout">' + panel('Activity trends',
    '<p class="analysis-help">Daily averages use logged days. Comparisons use the preceding '
    + analysisRange + ' days. Today’s totals may still change.</p>' + analysisCards(overview.metrics), controls)
    + analysisChart(metric, overview.days, selected)
    + '<div class="detail-grid"><div class="detail-stack">' + analysisHighlights(overview) + analysisHabitsPanel(overview.days) + '</div>'
    + '<div class="detail-stack">' + panel('Day breakdown',
      '<p class="analysis-help">' + escape(dateLabel(dayDate(selected.day))) + '</p>'
      + breakdown(new Map(overview.metrics.map((item) => [item.label, analysisValue(item, selected.values[item.key])])), (value) => value)
      + '<details class="analysis-entries"><summary>Activity log (' + selected.entries.length + ')</summary>'
      + entryRows(selected.entries) + '</details>') + analysisPlanning(overview.days) + '</div></div></div>';
}

function sectionPage(entries) {
  if (page === 'analysis') return analysisPage();
  if (page === 'habits') return habitsPage();
  if (page === 'goals') return goalsPanel();
  if (page === 'tasks') return panel('Your tasks', taskRows(tasksOrdered()), action('New task', 'task:new', 'plus', 'button primary'));
  if (page === 'history') return '<div class="detail-grid">'
    + panel('Activity log', '<p class="empty">' + number(totals(entries).steps) + ' total steps</p>' + entryRows(entries))
    + chart() + '</div>';
  const filtered = entries.filter((entry) => entryType(entry) === page);
  const buttons = action(page === 'study' ? 'Log study' : page === 'food' ? 'Log food' : 'Log exercise', 'entry:' + page, 'plus', 'button primary');
  if (page === 'study') {
    const subjects = new Map();
    const firstDay = shiftDay(day, -6);
    for (const entry of data.entries.filter((item) =>
      item.kind === 'study' && dateKey(item.at) >= firstDay && dateKey(item.at) <= day)) {
      subjects.set(entry.title, (subjects.get(entry.title) || 0) + entry.seconds);
    }
    return '<div class="hero-grid">' + focusCard() + chart() + '</div><div class="detail-grid">'
      + panel('Study sessions', entryRows(filtered), buttons)
      + panel('Study by subject · 7 days', breakdown(subjects, (seconds) => duration(Math.floor(seconds / 60)))) + '</div>';
  }
  if (page === 'food') {
    const waterEntries = entries.filter((entry) => entryType(entry) === 'water');
    const sum = totals([...filtered, ...waterEntries]);
    const macros = new Map([
      ['Calories', number(sum.calories) + ' kcal'], ['Protein', number(sum.protein) + ' g'],
      ['Water', litres(sum.water) + ' / ' + litres(data.goals.water) + ' L'],
    ]);
    return '<div class="detail-grid"><div class="detail-stack">' + panel('Meals', entryRows(filtered), buttons)
      + panel('Water log', entryRows(waterEntries), action('Log water', 'entry:water', 'plus', 'button primary')) + '</div>'
      + panel('Daily intake', breakdown(macros, (amount) => amount)) + '</div>';
  }
  const reps = new Map();
  for (const entry of filtered.filter((entry) => entry.mode === 'Quick set')) {
    reps.set(entry.title, (reps.get(entry.title) || 0) + (entry.series ? entry.series.reduce((n,r) => n+r.reps,0) : entry.reps * entry.sets));
  }
  const steps = entries.filter((entry) => entry.kind === 'steps');
  const rounds = filtered.filter(e => e.mode === 'MMA').flatMap(e => e.series || []);
  const stats = totals(filtered).sets + ' sets' + (rounds.length ? ' · ' + rounds.length + ' rounds · ' +
    number(rounds.reduce((sum,row) => sum + row.seconds,0)/60) + ' min MMA' : '');
  return '<div class="detail-grid"><div class="detail-stack">' + panel('Exercise log', (filtered.length ? '<p class="training-stats">' + stats + '</p>' + entryRows(filtered)
      : '<p class="empty">Log gym sets, calisthenics, MMA rounds or a run.</p>'), buttons)
    + panel('Progress · 30 days', progressView(data.entries, escape)) + '</div>'
    + '<div class="detail-stack">' + panel('Step log',
      '<p class="empty">' + number(totals(steps).steps) + ' total steps</p>' + entryRows(steps),
      action('Update steps', 'entry:steps', 'plus', 'button primary'))
    + (reps.size ? panel('Quick-set totals', breakdown(reps, (amount) => amount + ' reps')) : '') + '</div></div>';
}

function breakdown(items, format) {
  if (!items.size) return '<p class="empty">No time logged in the past seven days.</p>';
  return '<dl class="breakdown">' + [...items].map(([label, value]) =>
    '<div><dt>' + escape(label) + '</dt><dd>' + escape(format(value)) + '</dd></div>').join('') + '</dl>';
}

function settingsPage() {
  return '<div class="settings-grid">' + panel('Daily goals', '<p>Study ' + duration(data.goals.minutes) + ' · ' + number(data.goals.calories) + ' kcal · '
    + number(data.goals.protein) + ' g protein · ' + litres(data.goals.water) + ' L water</p>'
    + '<p>' + number(data.goals.steps) + ' steps · ' + number(data.goals.pushUps) + ' push-ups · '
    + number(data.goals.squats) + ' squats</p>', action('Edit goals', 'goals', 'edit', 'text-button'))
    + panel('Account', '<p>Signed in as <strong>' + escape(account.email) + '</strong></p>')
    + panel('Ask Streak', '<p>Questions and recent tracker summaries go to Groq only when you ask.</p>'
      + (aiSyncFailed ? '<p>AI settings could not sync. Changes apply to this tab until reload.</p>' : '')
      + action(coach.on() ? 'Turn AI off' : 'Turn AI on', 'toggle-ai', null))
    + panel('Sync', '<p>' + syncStatus + '</p>'
      + (syncError ? '<p role="alert">' + escape(syncError) + '</p>' : '')
      + '<div class="settings-actions">' + action('Retry sync', 'cloud:retry', null)
      + action('Export JSON', 'export', 'download') + '</div>')
    + panel('Reminders', '<p>' + alerts.label() + '</p><p>Set “Remind me at” on a task. In-page reminders work while this site is open.</p>'
      + '<div class="settings-actions">' + (alerts.supported ? action('Enable notifications', 'notifications:enable', 'bell') : '')
      + (alerts.permission() ? action('Test alert','notifications:test',null)
        + action('Disable background push','notifications:disable',null) : '') + '</div>') + '</div>';
}

function render() {
  if (session !== account) return;
  const current = page === 'today' ? 'Today' : pages.find(([key]) => key === page)?.[1] || 'Settings';
  const title = page === 'today' && day === dateKey() ? 'Today, ' + escape(profileName) + '.' : current;
  const date = dateLabel(dayDate(['habits', 'goals'].includes(page) ? habitDay() : day));
  const entries = getEntries();
  root.innerHTML = sidebar() + '<div class="workspace">' + toolbar() + '<main id="main">'
    + '<div class="page-heading"><div><div class="date-label">' + escape(date) + '</div><h1>' + title + '</h1></div>'
    + '</div>' + (page !== 'settings' && (syncError || !remote)
      ? '<div class="panel sync-notice"><span>' + (syncError ? 'Firebase sync needs attention.' : 'Connecting to your account…')
        + '</span>' + action('Sync settings', 'page:settings', null, 'text-button') + '</div>' : '')
    + (page === 'today' ? todayPage(entries) : page === 'settings' ? settingsPage() : sectionPage(entries))
    + '</main></div>';
}

function openForm(title, body, save, { removeItem, startTask, submit = 'Save', destructive = false } = {}) {
  const isOpen = editor.open;
  editor.innerHTML = '<form><div class="dialog-top"><h2>' + title + '</h2>'
    + iconButton('Close', 'close', 'close') + '</div><div class="form-fields">' + body
    + '</div><p class="form-feedback" role="alert"></p><div class="form-actions">'
    + (removeItem ? action('Delete', 'delete', null, 'button danger') : '')
    + (startTask ? action('Start study', 'task-study', 'play') : '')
    + (destructive ? action('Cancel', 'close', null, 'button', 'autofocus') : '')
    + '<button class="button ' + (destructive ? 'danger' : 'primary') + '" type="submit">' + submit + '</button></div></form>';
  formHandler = save;
  const form = editor.querySelector('form');
  if (removeItem) form.querySelector('[data-action="delete"]').onclick = () => {
    submitForm(async () => { await removeItem(); notify('Entry deleted'); });
  };
  if (startTask) form.querySelector('[data-action="task-study"]').onclick = startTask;
  if (!isOpen) editor.showModal();
}

function field(label, key, value = '', options = {}) {
  const { type = 'text', required = false, min, max, step, placeholder = '' } = options;
  return '<label>' + label + '<input name="' + key + '" type="' + type + '" value="' + escape(value) + '"'
    + (required ? ' required' : '') + (min === undefined ? '' : ' min="' + min + '"')
    + (max === undefined ? '' : ' max="' + max + '"') + (step ? ' step="' + step + '"' : '')
    + (type === 'text' ? ' maxlength="140"' : '') + ' placeholder="' + escape(placeholder) + '"></label>';
}

function numeric(label, key, value, { step = 'any', min = 0, required = true } = {}) {
  return field(label, key, value, { type: 'number', step, min, required });
}

function select(label, key, values, picked) {
  return '<label>' + label + '<select name="' + key + '">' + values.map((value) =>
    '<option' + (value === picked ? ' selected' : '') + '>' + escape(value) + '</option>').join('') + '</select></label>';
}

function getText(fields, key) {
  const value = String(fields.get(key) || '').trim();
  if (key === 'title' && !value) throw new Error('Enter a name to continue.');
  return value;
}

function getDate(fields, key) {
  const value = fields.get(key);
  return value ? new Date(value).getTime() : null;
}

function stepForm(item) {
  const selectedDay = item ? dateKey(item.at) : day;
  const current = getEntries(selectedDay).find((entry) => entry.kind === 'steps');
  openForm('Update steps',
    '<p class="empty">' + escape(dateLabel(dayDate(selectedDay)))
    + ' · Enter your current total for this day.</p>'
    + numeric('Total steps', 'steps', current?.steps, { min: 0, step: 1 }),
    async (values) => {
      const count = String(values.get('steps') ?? '').trim();
      const steps = Number(count);
      if (!count || !Number.isSafeInteger(steps) || steps < 0) throw new Error('Enter a whole number of steps, zero or higher.');
      const at = new Date(dayDate(selectedDay)).getTime();
      await put('entries', { id: stepTotalId(selectedDay), kind: 'steps', title: 'Steps', at, steps });
      notify('Step total updated');
    });
}

function entryForm(kind, item, repeat = false) {
  if (kind === 'training') {
    const timestamp = item && !repeat ? item.at : day === dateKey() ? Date.now() : Date.parse(dayDate(day));
    return workoutForm(item, timestamp, repeat, {
      editor, openForm, field, numeric, select, escape,
      titles: mode => data.entries.filter(e => e.mode === mode).map(e => e.title),
      removeItem: item && !repeat ? () => remove('entries', item.id) : null,
      async save(values) {
        const mode = getText(values,'mode');
        const at = getDate(values,'at');
        const entry = { id:item && !repeat ? item.id : uid(), kind, mode, at,
          title:getText(values,'title'), note:getText(values,'note') };
        if (mode === 'Run') {
          entry.distance = Number(values.get('distance'));
          entry.minutes = Number(values.get('minutes'));
        } else {
          entry.series = readSeries(values,mode);
          entry.sets = mode === 'MMA' ? 0 : entry.series.length;
        }
        await put('entries',entry);
        if (dateKey(at) !== day) pickDay(dateKey(at));
        notify('Exercise saved');
      },
    });
  }
  if (kind === 'steps') return stepForm(item);
  const base = kind === 'water' ? '' : field(kind === 'study' ? 'Subject' : kind === 'food' ? 'Meal or food' : 'Exercise or workout',
    'title', item?.title, { required: true });
  const timestamp = item?.at ?? (day === dateKey() ? Date.now() : new Date(dayDate(day)).getTime());
  let fields;
  if (kind === 'water') {
    fields = numeric('Water (L)', 'litres', item?.litres, { min: 0.001, step: 0.001 });
  } else if (kind === 'study') {
    fields = field('Topic or notes', 'note', item?.note) + numeric('Minutes studied', 'minutes',
      item ? Math.floor(item.seconds / 60) : '', { step: 1, min: 0 });
  } else if (kind === 'food') {
    fields = (item ? '' : select('Saved foods', 'preset', ['Custom entry', ...Object.keys(foods)], 'Custom entry'))
      + '<div class="field-pair">' + numeric('Calories (kcal)', 'calories', item?.calories)
      + numeric('Protein (g)', 'protein', item?.protein) + '</div>';
  }

  openForm((item ? 'Edit ' : 'Log ') + { study: 'study session', food: 'food', training: 'exercise', water: 'water' }[kind],
    base + fields + field('Logged at', 'at', localInput(timestamp), { type: 'datetime-local', required: true }),
    async (values) => {
      const title = kind === 'water' ? 'Water' : getText(values, 'title');
      const at = getDate(values, 'at');
      const readNumber = (key) => Number(values.get(key) || 0);
      const entry = { ...(kind === 'food' ? item : undefined), id: item?.id ?? uid(), title, at, kind };
      if (kind === 'water') {
        entry.litres = readNumber('litres');
        if (!Number.isFinite(entry.litres) || entry.litres <= 0) throw new Error('Enter an amount greater than zero.');
        // Use the existing nutrition document format so approved browsers can sync water with the published rules.
        Object.assign(entry, { kind: 'food', calories: 0, protein: 0 });
      } else if (kind === 'study') {
        entry.seconds = readNumber('minutes') * 60 + (item ? item.seconds % 60 : 0);
        if (entry.seconds <= 0) throw new Error('Enter the time you studied.');
        entry.note = getText(values, 'note');
        if (item?.taskId) entry.taskId = item.taskId;
      } else if (kind === 'food') {
        for (const key of ['calories', 'protein']) entry[key] = readNumber(key);
      }
      await put('entries', entry);
      if (dateKey(at) !== day) pickDay(dateKey(at));
      notify(item ? 'Entry updated' : 'Entry logged');
    }, { removeItem: item ? () => remove('entries', item.id) : null });

  const form = editor.querySelector('form');
  if (form.elements.preset) form.elements.preset.addEventListener('change', () => {
    const preset = form.elements.preset.value;
    const values = foods[preset];
    if (values) {
      const keys = ['calories', 'protein'];
      form.elements.title.value = preset;
      keys.forEach((key, index) => { form.elements[key].value = values[index] ?? ''; });
    }
  });
}

function personalGoalForm(goal) {
  openForm(goal ? 'Edit goal' : 'New goal',
    field('Goal', 'title', goal?.title, { required: true })
    + field('Deadline', 'deadline', goal?.deadline, { type: 'date', required: true, min: '0001-01-01', max: '9999-12-31' })
    + field('Next step', 'nextStep', goal?.nextStep, { placeholder: 'One thing you can do today' })
    + field('Progress (%)', 'progress', goal?.progress ?? 0, { type: 'number', required: true, min: 0, max: 100, step: 1 }),
    async (fields) => {
      const values = readGoal(fields);
      if (goal) await activeAccount().update('personalGoals', goal.id, values);
      else await put('personalGoals', { id: uid(), ...values });
      notify(values.progress === 100 ? 'Goal completed!' : goal ? 'Goal updated' : 'Goal added');
    });
}

function confirmGoalDeletion(goal) {
  openForm('Delete goal?', '<p>Remove <strong>' + escape(goal.title) + '</strong> from your goals?</p>',
    async () => {
      await remove('personalGoals', goal.id);
      notify('Goal deleted');
    }, { submit: 'Delete goal', destructive: true });
}

function taskForm(task) {
  openForm(task ? 'Edit task' : 'New task',
    field('Task', 'title', task?.title, { required: true }) + field('Subject or project', 'subject', task?.subject)
    + field('Deadline', 'due', localInput(task?.due), { type: 'datetime-local' })
    + field('Remind me at', 'remind', localInput(task?.remind), { type: 'datetime-local' }),
    async (values) => {
      const due = getDate(values, 'due');
      const remind = getDate(values, 'remind');
      if (remind && remind !== task?.remind && remind <= Date.now()) throw Error('Choose a future reminder time.');
      await put('tasks', { id: task?.id ?? uid(), title: getText(values, 'title'),
        subject: getText(values, 'subject'), due, remind, done: task?.done ?? false });
      if (remind && !alerts.permission()) notify('Reminder saved · Enable device alerts in Settings', () => go('settings'), 'Settings');
      else notify(task ? 'Task updated' : 'Task added');
    }, {
      removeItem: task ? () => remove('tasks', task.id) : null,
      startTask: task && !task.done ? () => studyForm(task) : null,
    });
}

function studyForm(task) {
  openForm('Start study session', field('Subject', 'title', task?.subject || task?.title, { required: true, placeholder: 'Computer Networks' })
    + field('Topic or notes', 'note', task?.subject ? task.title : '', { placeholder: 'Subnetting practice' }),
  async (values) => {
    const at = Date.now();
    const timer = { id: uid(), title: getText(values, 'title'), note: getText(values, 'note'),
      runningSince: at, accumulated: 0, taskId: task?.id ?? null };
    await changeTimer((current) => {
      if (current) throw new Error('Finish the active study session before starting another.');
      return { timer };
    });
    pickDay(dateKey());
    go('study');
  }, { submit: 'Start timer' });
}

function alterTimer(mode) {
  const at = Date.now();
  const expected = data.timer;
  return changeTimer((current) => {
    if (!current || current.id !== expected?.id || current.runningSince !== expected.runningSince
        || current.accumulated !== expected.accumulated) throw new Error('The active timer changed on another tab or device.');
    if (mode === 'finish') {
      return { timer: null, entry: { id: current.id, kind: 'study', title: current.title, note: current.note,
        at, seconds: Math.floor(elapsed(current, at) / 1000), taskId: current.taskId } };
    }
    return { timer: { ...current, accumulated: elapsed(current, at), runningSince: current.runningSince ? null : at } };
  });
}

function goalForm() {
  const fields = [
    ['Study minutes', 'minutes', { step: 1, min: 1 }],
    ['Calories (kcal)', 'calories', { step: 1, min: 1 }],
    ['Protein (g)', 'protein', { min: 1 }],
    ['Water (L)', 'water', { min: 0.001, step: 0.001 }],
    ['Steps', 'steps', { step: 1, min: 1 }],
    ['Push-ups', 'pushUps', { step: 1, min: 1 }],
    ['Squats', 'squats', { step: 1, min: 1 }],
  ];
  openForm('Edit daily goals', fields.map(([label, key, options]) =>
    numeric(label, key, data.goals[key], options)).join(''), async (values) => {
    const newGoals = Object.fromEntries(fields.map(([, key]) => [key, Number(values.get(key))]));
    if ([newGoals.steps, newGoals.pushUps, newGoals.squats].some((value) => !Number.isSafeInteger(value) || value < 1)) {
      throw new Error('Enter positive whole numbers for steps, push-ups, and squats.');
    }
    await activeAccount().goals(newGoals);
    notify('Daily goals saved');
  });
}

function habitForm(habit) {
  if (habitSyncError || habitsWaiting()) return notify(habitSyncError || 'Wait for habits to sync.');
  const schedule = habit?.versions.at(-1);
  const sourceLabel = schedule ? sources[schedule.source] ?? sources.nutrition : sources.manual;
  const calories = schedule?.source === 'calories' ? schedule.target : schedule?.target?.calories ?? data.goals.calories;
  const protein = schedule?.source === 'protein' ? schedule.target : schedule?.target?.protein ?? data.goals.protein;
  const movementSteps = schedule?.source === 'steps' ? schedule.target : schedule?.target?.steps ?? data.goals.steps;
  const pushUps = schedule?.target?.pushUps ?? data.goals.pushUps;
  const squats = schedule?.target?.squats ?? data.goals.squats;
  const checked = schedule?.days ?? everyDay;
  const options = [...everyDay.slice(1), 0].map((day) =>
    '<label><input type="checkbox" name="habitDay" value="' + day + '"' + (checked.includes(day) ? ' checked' : '')
    + '><span>' + weekdays[day] + '</span></label>').join('');
  openForm(habit ? 'Edit habit' : 'New habit', field('Habit name', 'title', habit?.title, { required: true, placeholder: 'Practise Japanese' })
    + '<fieldset class="habit-weekdays"><legend>Scheduled days</legend>' + options + '</fieldset>'
    + select('How it counts', 'source', Object.values(sources), sourceLabel)
    + '<div data-goal="study">' + numeric('Study minutes', 'studyGoal', schedule?.source === 'study' ? schedule.target : 120, { min: 1, step: 1 }) + '</div>'
    + '<div data-goal="water">' + numeric('Litres of water', 'waterGoal', schedule?.source === 'water' ? schedule.target : data.goals.water, { min: 0.001, step: 0.001 }) + '</div>'
    + '<div data-goal="steps">' + numeric('Daily step target', 'stepsGoal',
      schedule?.source === 'steps' ? schedule.target : data.goals.steps, { min: 1, step: 1 }) + '</div>'
    + '<div data-goal="movement"><div class="field-pair">'
    + numeric('Daily steps', 'movementStepsGoal', movementSteps, { min: 1, step: 1 })
    + numeric('Daily push-ups', 'pushUpsGoal', pushUps, { min: 1, step: 1 })
    + numeric('Daily squats', 'squatsGoal', squats, { min: 1, step: 1 }) + '</div>'
    + '<p class="empty">All three targets must be met. Quick logs and exercises named Push-ups or Squats count.</p></div>'
    + '<div data-goal="nutrition"><div class="field-pair">'
    + numeric('Calorie target (kcal)', 'caloriesGoal', calories, { min: 1 })
    + numeric('Protein target (g)', 'proteinGoal', protein, { min: 0.1 }) + '</div>'
    + '<p class="empty">Both must count. Up to ' + calorieAllowance + ' kcal over is allowed. Protein must be less than '
    + proteinShortfall + ' g below target, with no upper limit.</p></div>'
    + (habit ? '<p class="empty">Schedule and target changes take effect tomorrow in India.</p>' : ''),
  async (values) => {
    const days = values.getAll('habitDay').map(Number).sort((a, b) => a - b);
    if (!days.length) throw new Error('Choose at least one scheduled day.');
    const source = Object.keys(sources).find((key) => sources[key] === values.get('source'));
    let target = Number(values.get(source + 'Goal') ?? 1);
    if (source === 'nutrition') {
      target = { calories: Number(values.get('caloriesGoal')), protein: Number(values.get('proteinGoal')) };
    }
    if (source === 'movement') {
      target = {
        steps: Number(values.get('movementStepsGoal')),
        pushUps: Number(values.get('pushUpsGoal')),
        squats: Number(values.get('squatsGoal')),
      };
    }
    const targets = typeof target === 'object' ? Object.values(target) : [target];
    if (targets.some((amount) => !Number.isFinite(amount) || amount <= 0)) {
      throw new Error('Enter targets greater than zero.');
    }
    if (['steps', 'movement'].includes(source) && !targets.every(Number.isSafeInteger)) {
      throw new Error('Enter whole numbers for your activity targets.');
    }
    const latest = habit && data.habits.find((item) => item.id === habit.id);
    if (habit && (!latest || latest.archivedOn || latest.deleting)) throw new Error('This habit is no longer editable.');
    const next = updateHabit(latest, latest?.id || uid(), getText(values, 'title'), { days, source, target }, habitDay());
    await put('habits', next);
    selectedHabit = next.id;
    selectedMonth = undefined;
    go('habits');
    notify(habit ? 'Habit updated' : 'Habit created');
  }, { submit: habit ? 'Save' : 'Create habit' });
  const form = editor.querySelector('form');
  const setFields = () => {
    for (const group of form.querySelectorAll('[data-goal]')) {
      group.hidden = sources[group.dataset.goal] !== form.elements.source.value;
      for (const input of group.querySelectorAll('input')) input.disabled = group.hidden;
    }
  };
  form.elements.source.addEventListener('change', setFields);
  setFields();
}

async function toggleHabitCheck(habit, onDay) {
  if (!habit || habit.deleting || habitSyncError || habitsWaiting()) return;
  const { today, checks, activity } = habitContext();
  const state = habitState(habit, onDay, today, checks, activity);
  if (state.source !== 'manual' || onDay > today || state.status === 'off') return;
  const check = { id: checkId(habit, onDay), habitId: habit.id, day: onDay };
  if (state.status === 'done') {
    await remove('habitChecks', check.id);
    if (session === account) notify('Check-in removed', () => put('habitChecks', check));
  } else {
    await put('habitChecks', check);
    checks.add(check.id);
    const { current } = habitStats(habit, today, checks, activity);
    const message = onDay === today && streakMilestones.includes(current)
      ? habit.title + ' · ' + current + ' scheduled days in a row!'
      : habit.title + ' completed';
    if (session === account) notify(message, () => remove('habitChecks', check.id));
  }
}

async function archiveHabit(habit) {
  if (!habit || habit.archivedOn || habit.deleting) return;
  await put('habits', { ...habit, archivedOn: habitDay() });
  if (session !== account) return;
  notify('Habit archived', () => {
    if (data.habits.some((item) => item.id === habit.id && !item.deleting)) return put('habits', habit);
  });
}

function confirmHabitDeletion(habit) {
  if (!habit) return;
  openForm('Delete habit?', '<p>This permanently removes <strong>' + escape(habit.title)
    + '</strong> and its streak history. Your study, water, and workout logs stay in your activity history.</p>', async () => {
    await activeAccount().deleteHabit(habit.id);
    if (selectedHabit === habit.id) {
      selectedHabit = undefined;
      selectedMonth = undefined;
      render();
    }
    notify('Habit deleted');
  }, { submit: 'Delete habit', destructive: true });
}

async function submitForm(save) {
  if (savePending) return;
  const submit = editor.querySelector('[type="submit"]');
  const feedback = editor.querySelector('.form-feedback');
  savePending = true;
  submit.disabled = true;
  try {
    await save();
    editor.close();
  } catch (error) {
    feedback.textContent = error.message || 'The change could not be saved.';
  } finally {
    savePending = false;
    submit.disabled = false;
  }
}

editor.addEventListener('submit', (event) => {
  event.preventDefault();
  const values = new FormData(event.target);
  submitForm(() => formHandler(values));
});
editor.addEventListener('click', (event) => {
  if (event.target.closest('[data-action="close"]') && !savePending) editor.close();
});
editor.addEventListener('cancel', (event) => {
  if (savePending) event.preventDefault();
});

function go(destination) {
  if (![...pages.map(([key]) => key), 'settings'].includes(destination)) destination = 'today';
  const changedRange = (page === 'analysis') !== (destination === 'analysis');
  const trainingChanged = (page === 'training') !== (destination === 'training');
  page = destination;
  if (changedRange && page === 'analysis') {
    if (day > dateKey()) day = dateKey();
    analysisDay = day;
  }
  if ((changedRange || trainingChanged) && remote) watchEntries();
  if (location.hash !== '#' + page) history.pushState(null, '', '#' + page);
  render();
  if (page === 'settings') alerts.update('status');
}
window.addEventListener('hashchange', () => go(location.hash.slice(1)));
window.addEventListener('popstate', () => go(location.hash.slice(1)));

function pickDay(next) {
  if (page === 'analysis' && next > dateKey()) return;
  if (day === next) return;
  day = next;
  if (page === 'analysis') analysisDay = day;
  if (remote) {
    data.entries = [];
    watchEntries();
  }
  render();
}

async function exportData() {
  const snapshot = { ...data, ...await activeAccount().export() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'streakraj-' + account.accountId + '-' + dateKey() + '.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const alerts = createAlerts({account,token:() => cloud.aiToken(account.email),notify,render,current:() => session === account});
const notified = new Set();
navigator.serviceWorker?.addEventListener('message', (event) => {
  if (event.data?.type === 'open-tasks' && event.data.uid === account.accountId) go('tasks');
});

function showDueReminders() {
  if (session !== account) return;
  const now = Date.now();
  const due = data.tasks.filter((task) => !task.done && task.remind
    && task.remind <= now && now - task.remind <= 600000);
  for (const task of due) {
    const key = 'streak.reminded.' + account.accountId + '.' + task.id + '.' + task.remind;
    if (notified.has(key)) continue;
    notified.add(key);
    try {
      if (localStorage.getItem(key)) continue;
      localStorage.setItem(key, 'yes');
    } catch { /* The in-memory set limits repeats when storage is disabled. */ }
    notify('Reminder · ' + task.title);
    if ('Notification' in window && Notification.permission === 'granted') {
      alerts.show(task.title,key).catch(() => notify('Reminder · ' + task.title));
    }
  }
}

async function toggleAI() {
  const next = coach.toggled();
  if (!aiSyncFailed) await activeAccount().savePreferences(next);
  coach.setPreferences(next);
  render();
}

root.addEventListener('click', (event) => {
  if (session !== account) return;
  const control = event.target.closest('[data-ai]');
  if (control?.dataset.ai) {
    if (coach.on()) return coach.open();
    const reason = aiSyncFailed ? 'Your AI preference could not sync. You can enable AI in this tab until reload.' : 'AI is turned off for your account.';
    return openForm('Ask Streak', '<p class="coach-consent">' + reason + '</p><p>Groq receives your question and recent tracker summaries only when you ask.</p>',
      async () => { await toggleAI(); coach.open(); },
      { submit: aiSyncFailed ? 'Enable for this tab' : 'Turn AI on' });
  }
  const command = event.target.closest('[data-action]')?.dataset.action;
  if (!command) return;
  const [type, key, detail] = command.split(':');
  if (type === 'account' && key === 'sign-out') return safe(async () => { try { await alerts.disable(); } finally { await cloud.signOut(); } });
  if (type === 'goal') {
    if (key === 'new') return personalGoalForm();
    const goal = data.personalGoals.find((item) => item.id === detail);
    if (!goal) return;
    if (key === 'edit') return personalGoalForm(goal);
    if (key === 'delete') return confirmGoalDeletion(goal);
    if (key === 'complete' && goal.progress < 100) return safe(async () => {
      await activeAccount().update('personalGoals', goal.id, { progress: 100 });
      notify('Goal completed!');
    });
  }
  if (type === 'habit') {
    const habit = data.habits.find((item) => item.id === detail);
    if (key === 'new' || key === 'edit') return habitForm(habit);
    if (key === 'archive') return safe(() => archiveHabit(habit));
    if (key === 'delete') return confirmHabitDeletion(habit);
    if (key === 'view') {
      selectedHabit = detail;
      selectedMonth = undefined;
      return go('habits');
    }
  }
  if (type === 'habit-check') {
    const habit = data.habits.find((item) => item.id === key);
    return safe(() => toggleHabitCheck(habit, detail));
  }
  if (type === 'habit-month') {
    const month = selectedMonth || habitDay().slice(0, 7);
    selectedMonth = moveHabitDay(month + '-01', key === 'prev' ? -1 : 32).slice(0, 7);
    return render();
  }
  if (type === 'analysis') {
    if (key === 'range' && [7, 30].includes(Number(detail))) {
      analysisRange = Number(detail);
      analysisDay = day;
      watchEntries();
    }
    if (key === 'metric' && analysisMetrics.some(({ key }) => key === detail)) analysisMetric = detail;
    if (key === 'day') analysisDay = detail;
    return render();
  }
  if (type === 'page') return go(key);
  if (type === 'date') return pickDay(key === 'today' ? dateKey() : shiftDay(day, key === 'prev' ? -1 : 1));
  if (type === 'pick') return pickDay(key);
  if (type === 'repeat') return entryForm('training', data.entries.find(e => e.id === key), true);
  if (type === 'edit') {
    const item = getEntries(page === 'analysis' ? analysisDay ?? day : day).find((entry) => entry.id === key);
    if (item) entryForm(entryType(item), item);
    return;
  }
  if (type === 'entry') return entryForm(key);
  if (type === 'task') return taskForm(data.tasks.find((task) => task.id === key));
  if (type === 'check') {
    const item = data.tasks.find((task) => task.id === key);
    if (item) safe(() => put('tasks', { ...item, done: !item.done }));
  }
  if (type === 'timer') {
    if (key === 'start') return studyForm();
    safe(async () => {
      await alterTimer(key);
      if (key === 'finish') {
        pickDay(dateKey());
        notify('Study session saved');
      }
    });
  }
  if (type === 'quick') {
      const exercise = quickSets[key];
    const entry = { id: uid(), at: Date.now(), kind: 'training', mode: 'Quick set',
      ...exercise, sets: 1 };
    safe(async () => {
      await put('entries', entry);
      if (session !== account) return;
      pickDay(dateKey());
      notify(entry.title + ' · ' + entry.reps + ' reps logged', () => remove('entries', entry.id));
    });
  }
  if (type === 'toggle-ai') return safe(toggleAI);
  if (type === 'goals') goalForm();
  if (type === 'export') safe(exportData);
  if (type === 'notifications') return alerts.update(key);
  if (type === 'cloud' && key === 'retry') safe(retrySync);
  if (type === 'add') {
    openForm('Quick add', '<div class="quick-menu">'
      + action('Study session', 'choose:study', 'study') + action('Exercise', 'choose:training', 'training')
      + action('Food', 'choose:food', 'food') + action('Task', 'choose:tasks', 'tasks')
      + action('Water', 'choose:water', 'water') + action('Steps', 'choose:steps', 'steps')
      + '</div>', null);
    editor.querySelector('.form-actions').hidden = true;
    editor.querySelector('.quick-menu').onclick = (event) => {
      const kind = event.target.closest('button')?.dataset.action.split(':')[1];
      if (kind === 'tasks') taskForm();
      else if (kind) entryForm(kind);
    };
  }
});

let lastStreakMinute;
function tick() {
  const today = dateKey();
  if (today !== lastToday) {
    if (day === lastToday) pickDay(today);
    lastToday = today;
  }
  const todayInIndia = habitDay();
  if (todayInIndia !== lastHabitDay) {
    lastHabitDay = todayInIndia;
    watchLinkedEntries();
    render();
  }
  const minute = Math.floor(Date.now() / 60000);
  if (minute !== lastStreakMinute) {
    lastStreakMinute = minute;
    const clockLabel = root.querySelector('[data-streak-time]');
    if (clockLabel) {
      const { urgent, left } = streakDeadline();
      clockLabel.textContent = left;
      clockLabel.closest('.streak-warning').classList.toggle('urgent', urgent);
    }
  }
  const display = document.querySelector('#timer-display');
  if (display) display.textContent = clock(elapsed(data.timer));
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { tick(); showDueReminders(); }
});

go(location.hash.slice(1));
setInterval(tick, 1000);
setInterval(showDueReminders, 10000);
safe(startSync);
window.addEventListener('online', () => {
  if (syncError || syncStatus === 'Waiting for Firestore' || syncStatus === 'Changes waiting to sync') safe(retrySync);
});
