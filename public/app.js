import { icon } from './icons.js';
import { firebaseConfig } from './config.js';
import { connect } from './cloud.js';
import { blank, loadSharedLocal, profileStorageKey, dateKey, shiftDay, localInput, clock, elapsed, duration, totals, normalizeGoals, entryType, quickSets } from './model.js';
import { checkId, dayStart, everyDay, habitDay, habitState, habitStats, indexHabitEntries, moveHabitDay, scheduleOn, sources, updateHabit, weekday, weekdays } from './habits.js';
import { profiles, selectedProfile } from './profiles.js';

const root = document.querySelector('#app');
const editor = document.querySelector('#editor');
const toast = document.querySelector('#toast');
const pages = [
  ['today', 'Today'], ['habits', 'Habits'], ['study', 'Study'], ['training', 'Training'],
  ['food', 'Nutrition'], ['tasks', 'Tasks'], ['history', 'History'],
];
const foods = {
  'Protein oats · 100 g': [350, 26],
  'Plant protein shake · 1 serving': [140, 26],
};
let profile = selectedProfile(location.search);
const storageKey = profileStorageKey('raj');
let data = loadSharedLocal();
let page = 'today';
let day = dateKey();
let deviceId;
let cloud;
let approvedWorkspace;
let activeWorkspace;
let stopApproval;
let approvalStatus = '';
let retryTimer;
let retryDelay = 10000;
let restartingNetwork = false;
let importInProgress = false;
let importError = '';
let importedWorkspace;
let remote;
let syncError = '';
let syncStatus = firebaseConfig ? 'Connecting to Firestore' : 'Browser storage';
let connecting = false;
let activating = false;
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
const habitMilestones = [7, 30, 100, 365];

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

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(data));
    render();
  } catch {
    render();
    notify('Browser storage is unavailable. Changes will last until this tab closes.');
  }
}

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
    syncError = 'Firestore denied access. Publish the sync rules and check this browser’s approval.';
  } else {
    syncError = error.message || 'Firebase could not connect.';
  }
  if (!remote) syncStatus = 'Could not connect to Firestore';
  if (['unavailable', 'deadline-exceeded', 'auth/network-request-failed'].includes(code)) scheduleReconnect();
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
    if (approvalStatus === 'checking' || syncStatus === 'Reconnecting to Firestore'
        || syncStatus === 'Waiting for Firestore') scheduleReconnect();
  }, retryDelay);
}

async function retrySync() {
  if (restartingNetwork || connecting || activating) return;
  if (!remote || syncError) {
    await startSync(true);
    return;
  }
  restartingNetwork = true;
  try {
    await cloud.reconnect();
  } catch (error) {
    showSyncError(error);
  } finally {
    restartingNetwork = false;
  }
}

function watchEntries() {
  entrySubscription?.();
  if (!remote) return;
  const start = new Date(shiftDay(day, -6) + 'T00:00:00').getTime();
  const end = new Date(shiftDay(day, 1) + 'T00:00:00').getTime();
  entrySubscription = remote.watchEntries(start, end, (entries, metadata) => {
    syncStatus = metadata.hasPendingWrites ? 'Changes waiting to sync'
      : metadata.fromCache ? 'Waiting for Firestore' : 'Firestore connected';
    data.entries = entries;
    if (metadata.fromCache) scheduleReconnect();
    else {
      resetReconnect();
      safe(importLocalChanges);
    }
    render();
  });
}

async function put(type, item) {
  if (activating) throw new Error('Sync is getting ready. Try again in a moment.');
  if (type === 'habitChecks' && !data.habits.some((habit) => habit.id === item.habitId && !habit.deleting)) {
    throw new Error('This habit is being deleted or has already been removed.');
  }
  if (remote) return remote.put(type, item);
  data[type] = [...data[type].filter((existing) => existing.id !== item.id), item];
  persist();
}

async function remove(type, id) {
  if (activating) throw new Error('Sync is getting ready. Try again in a moment.');
  if (remote) return remote.remove(type, id);
  data[type] = data[type].filter((item) => item.id !== id);
  persist();
}

async function changeTimer(operation) {
  if (activating) throw new Error('Sync is getting ready. Try again in a moment.');
  if (remote) return remote.timer(operation);
  const next = operation(data.timer);
  data.timer = next.timer;
  if (next.entry) data.entries.push(next.entry);
  persist();
  if (!data.timer && approvedWorkspace) safe(activateWorkspace);
}

function stopWorkspace() {
  subscriptions.forEach((unsubscribe) => unsubscribe());
  subscriptions = [];
  entrySubscription?.();
  entrySubscription = undefined;
  linkedSubscription?.();
  linkedSubscription = undefined;
  linkedRange = undefined;
  linkedLoading = false;
  linkedEntries = [];
  loadedHabitCollections.clear();
  habitSyncError = '';
  importError = '';
  if (remote) data = loadSharedLocal();
  remote = undefined;
  activeWorkspace = undefined;
}

async function startSync(reconnect = false) {
  if (connecting || activating) return;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  stopApproval?.();
  stopWorkspace();
  approvedWorkspace = undefined;
  approvalStatus = '';
  connecting = true;
  syncError = '';
  syncStatus = 'Connecting to Firestore';
  render();
  try {
    if (!cloud) cloud = await connect(firebaseConfig);
    else if (reconnect) await cloud.reconnect();
    deviceId = await cloud.browserId();
    approvalStatus = 'checking';
    syncStatus = 'Checking browser approval';
    scheduleReconnect();
    render();
    stopApproval = cloud.watchApproval(deviceId, (workspace, metadata) => {
      const valid = typeof workspace === 'string' && workspace.trim() && !workspace.includes('/');
      if (!valid && metadata.fromCache) return;
      if (!metadata.fromCache) resetReconnect();
      if (approvalStatus === 'checking') syncError = '';
      if (activeWorkspace !== workspace) stopWorkspace();
      approvedWorkspace = valid ? workspace : undefined;
      approvalStatus = valid ? 'approved' : 'missing';
      if (!approvedWorkspace) {
        syncError = '';
        syncStatus = 'Waiting for browser approval';
        render();
        return;
      }
      safe(activateWorkspace);
    }, (error) => {
      resetReconnect();
      approvalStatus = 'failed';
      showSyncError(error);
    });
  } catch (error) {
    showSyncError(error);
  } finally {
    connecting = false;
  }
}

async function activateWorkspace() {
  const workspace = approvedWorkspace;
  if (!workspace || activeWorkspace === workspace || activating) return;
  activating = true;
  syncError = '';
  syncStatus = 'Preparing Firestore sync';
  render();
  try {
    const destination = cloud.forWorkspace(workspace, showSyncError);
    remote = destination;
    activeWorkspace = workspace;
    data = blank();
    watchEntries();
    subscriptions = [
      remote.watch('tasks', (tasks) => { data.tasks = tasks; render(); }),
      remote.watchValue('timer', (value) => { data.timer = value ?? null; render(); }),
      remote.watchValue('goals', (value) => { data.goals = normalizeGoals(value); render(); }),
      ...['habits', 'habitChecks'].map((type) => remote.watch(type, (items) => {
        data[type] = items;
        loadedHabitCollections.add(type);
        if (type === 'habits') watchLinkedEntries();
        render();
      }, showHabitSyncError)),
    ];
  } catch (error) {
    showSyncError(error);
  } finally {
    activating = false;
    render();
    if (approvedWorkspace && approvedWorkspace !== workspace) safe(activateWorkspace);
  }
}

async function importLocalChanges() {
  if (!remote || importInProgress || importedWorkspace === remote) return;
  const destination = remote;
  const workspace = activeWorkspace;
  importInProgress = true;
  try {
    let legacyError;
    try { await destination.mergeLegacyRaji(); }
    catch (error) { legacyError = error; }
    for (const types of [['entries', 'tasks'], ['habits'], ['habitChecks']]) {
      if (remote !== destination) return;
      await copyBrowserLogs(destination, workspace, types);
    }
    const localTimer = loadSharedLocal().timer;
    if (remote === destination && localTimer) await destination.copyLocalTimer(localTimer);
    if (legacyError) throw legacyError;
    if (remote === destination) {
      importedWorkspace = destination;
      importError = '';
    }
  } catch (error) {
    if (remote === destination) {
      importError = 'Some older logs have not been added to the shared workspace yet. New changes still sync.';
      if (['unavailable', 'deadline-exceeded', 'aborted'].includes(error.code)) {
        setTimeout(() => {
          if (remote === destination) safe(importLocalChanges);
        }, 15000);
      }
    }
  } finally {
    importInProgress = false;
    render();
    if (remote && remote !== destination && syncStatus === 'Firestore connected') safe(importLocalChanges);
  }
}

function showHabitSyncError(error) {
  habitSyncError = error.code === 'permission-denied'
    ? 'Publish the updated Firestore rules to sync habits, then reload this page.'
    : error.message || 'Habit sync is temporarily unavailable.';
  render();
}

function watchLinkedEntries() {
  if (!remote) return;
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
      linkedEntries = entries;
      linkedLoading = false;
      render();
    }, (error) => {
      linkedLoading = false;
      showHabitSyncError(error);
    });
  }
}

function getEntries(key = day) {
  return data.entries.filter((entry) => dateKey(entry.at) === key).sort((a, b) => b.at - a.at);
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
    + '<div class="profile"><div class="avatar ' + profile.color + '">' + profile.initial + '</div><div><strong>' + profile.name + '</strong><small>'
    + (syncError ? 'Sync error' : syncStatus) + '</small></div></div></div></aside>';
}

function toolbar() {
  const today = day === dateKey();
  return '<header class="topbar"><span class="breadcrumb">Workspace <span>/</span> <strong>'
    + (pages.find(([key]) => key === page)?.[1] || 'Settings') + '</strong></span>'
    + '<div class="toolbar-actions">' + (page === 'habits' ? '' : '<div class="day-picker">'
    + iconButton('Previous day', 'date:prev', 'left') + action(today ? 'Today' : shortDate(dayDate(day)), 'date:today', 'calendar', 'date-current', 'title="Jump to today"')
    + iconButton('Next day', 'date:next', 'right') + '</div>')
    + action('Quick add', 'add', 'plus', 'button primary quick-add', 'aria-label="Quick add"')
    + '<button type="button" class="button switch-profile" data-action="profile:switch" title="Switch profile" aria-label="Switch profile, currently '
    + profile.name + '"><span class="avatar ' + profile.color + '" aria-hidden="true">' + profile.initial + '</span>'
    + profile.name + icon('switchProfile', 15) + '</button></div></header>';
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
  const setLabel = sum.sets === 1 ? 'set' : 'sets';
  const values = [
    ['Study time', duration(minutes), 'Goal ' + duration(data.goals.minutes), minutes / data.goals.minutes, 'clock', 'lilac'],
    ['Training', sum.sets + ' ' + setLabel, entries.filter((entry) => entry.kind === 'training').length + ' exercise logs', null, 'training', 'mint'],
    ['Calories', number(sum.calories) + ' <em>kcal</em>', 'Goal ' + number(data.goals.calories) + ' kcal', sum.calories / data.goals.calories, 'fire', 'peach'],
    ['Protein', number(sum.protein) + ' <em>g</em>', 'Goal ' + number(data.goals.protein) + ' g', sum.protein / data.goals.protein, 'protein', 'blue'],
    ['Water', litres(sum.water) + ' <em>L</em>', 'Goal ' + litres(data.goals.water) + ' L', sum.water / data.goals.water, 'water', 'aqua'],
  ];
  return '<section class="metric-grid" aria-label="Day summary">' + values.map(([label, amount, sub, progress, glyph, color]) =>
    '<article class="panel metric ' + color + '"><div class="metric-label"><span class="small-icon ' + color + '">'
    + icon(glyph, 17) + '</span>' + label + '</div><div class="metric-value">' + amount + '</div><div class="metric-sub">'
    + sub + '</div>' + (progress === null ? '<div class="metric-line"></div>' : '<progress aria-label="' + label + ' goal progress" max="1" value="' + Math.min(progress, 1) + '"></progress>') + '</article>'
  ).join('') + '</section>';
}

function summary(entry) {
  if (entry.kind === 'study') return duration(Math.floor(entry.seconds / 60)) + (entry.note ? ' · ' + entry.note : '');
  if (entryType(entry) === 'water') return litres(entry.litres) + ' L';
  if (entry.kind === 'food') return number(entry.calories) + ' kcal · ' + number(entry.protein) + ' g protein';
  if (entry.mode === 'Run') return number(entry.distance) + ' km · ' + duration(entry.minutes);
  if (entry.hold) return entry.sets + ' × ' + entry.hold + ' sec hold · ' + entry.mode;
  return entry.sets + ' × ' + entry.reps + ' reps' + (entry.weight ? ' · ' + number(entry.weight) + ' kg' : '') + ' · ' + entry.mode;
}

function entryRows(entries) {
  if (!entries.length) return '<p class="empty">No entries logged for this day.</p>';
  const colors = { study: 'lilac', food: 'peach', training: 'mint', water: 'aqua' };
  return '<ul class="rows">' + entries.map((entry) =>
    '<li><span class="small-icon ' + colors[entryType(entry)] + '">' + icon(entryType(entry), 17) + '</span>'
    + '<button type="button" class="row-title" data-action="edit:' + escape(entry.id) + '"><strong>' + escape(entry.title)
    + '</strong><small>' + escape(summary(entry)) + '</small></button><span class="row-time">' + time(entry.at)
    + '</span>' + iconButton('Edit ' + escape(entry.title), 'edit:' + escape(entry.id), 'edit') + '</li>').join('') + '</ul>';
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
  if (state.source === 'water') return litres(state.amount) + ' / ' + litres(state.target) + ' L';
  return state.status === 'done' ? 'Gym session logged' : 'Log a gym session';
}

function habitToggle(habit, onDay, state) {
  if (state.source !== 'manual') return state.status === 'done' && !linkedLoading
    ? '<span class="habit-done">' + icon('check', 16) + ' Done</span>' : '';
  const done = state.status === 'done';
  return action(done ? 'Undo' : 'Done', 'habit-check:' + habit.id + ':' + onDay,
    done ? null : 'check', done ? 'text-button' : 'button primary',
    'aria-label="' + (done ? 'Undo ' : 'Complete ') + escape(habit.title) + '"');
}

function todayHabits() {
  const link = action('All habits', 'page:habits', 'arrow', 'text-button');
  if (habitSyncError || habitsWaiting()) {
    return panel('Habits today', '<p class="empty">' + escape(habitSyncError || 'Loading habits…') + '</p>', link);
  }
  const { today, checks, activity } = habitContext();
  const due = data.habits.filter((habit) => !habit.archivedOn && !habit.deleting)
    .map((habit) => ({ habit, state: habitState(habit, today, today, checks, activity) }))
    .filter(({ state }) => state.status !== 'off')
    .sort((a, b) => Number(a.state.status === 'done') - Number(b.state.status === 'done'));
  if (!due.length) {
    const active = data.habits.some((habit) => !habit.archivedOn && !habit.deleting);
    return panel('Habits today', '<p class="empty">' + (active ? 'No habits scheduled today.' : 'Create a habit to start a streak.') + '</p>',
      active ? link : action('New habit', 'habit:new', 'plus', 'button primary'));
  }
  return panel('Habits today', '<ul class="rows habit-rows">' + due.map(({ habit, state }) =>
    '<li><span class="small-icon ' + (state.status === 'done' && !(linkedLoading && state.source !== 'manual') ? 'mint' : 'lilac') + '">'
    + icon(state.status === 'done' ? 'check' : 'habits', 17) + '</span>'
    + '<button type="button" class="row-title" data-action="habit:view:' + habit.id + '"><strong>' + escape(habit.title)
    + '</strong><small>' + escape(habitProgress(state)) + '</small></button>'
    + habitToggle(habit, today, state) + '</li>').join('') + '</ul>', link);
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
  const { today, checks, activity } = context;
  const habit = habits.find((item) => item.id === selectedHabit) || habits[0];
  const deleteButton = action(habit.deleting ? 'Finish deleting' : 'Delete habit', 'habit:delete:' + habit.id, null, 'button danger');
  const state = habitState(habit, today, today, checks, activity);
  const usesLinkedLogs = habit.versions.some((version) => version.source !== 'manual');
  const loading = linkedLoading && usesLinkedLogs;
  const stats = habitStats(habit, today, checks, activity);
  const schedule = scheduleOn(habit, habit.archivedOn || today);
  const pending = habit.versions.at(-1).from > today && !habit.archivedOn;
  const milestone = !loading && !habit.archivedOn && state.status === 'done' && habitMilestones.includes(stats.current)
    ? '<p class="habit-milestone">' + icon('fire', 19) + ' ' + stats.current + ' scheduled days in a row!</p>' : '';
  return '<div class="detail-grid habit-layout">' + panel('Your habits', '<ul class="rows habit-rows">' + habits.map((item) => {
    const current = habitState(item, today, today, checks, activity);
    const note = item.deleting ? 'Deletion pending' : item.archivedOn ? 'Archived' : current.status === 'off' ? 'Off today' : habitProgress(current);
    return '<li><button type="button" class="row-title habit-picker" data-action="habit:view:' + item.id
      + '" aria-pressed="' + (item.id === habit.id) + '"><strong>' + escape(item.title)
      + '</strong><small>' + escape(note) + '</small></button></li>';
  }).join('') + '</ul>', create) + panel(escape(habit.title),
    habit.deleting ? '<p class="empty">Finish deleting this habit and its check-ins.</p>' + deleteButton
      : '<div class="habit-details"><p>' + sources[schedule.source] + ' · '
    + (schedule.days.length === 7 ? 'Daily' : schedule.days.map((day) => weekdays[day]).join(', '))
    + (pending ? ' · Changes start tomorrow' : '') + '</p>'
    + '<dl class="habit-stats">' + [['Current streak', stats.current], ['Best streak', stats.best], ['Completed days', stats.completed]]
      .map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + (loading ? '…' : value) + '</dd></div>').join('') + '</dl>'
    + milestone + (habit.archivedOn ? '<p>Archived</p>' : state.status === 'off' ? '<p>Off today</p>'
      : '<div class="habit-current"><span>' + escape(habitProgress(state)) + '</span>' + habitToggle(habit, today, state) + '</div>')
    + habitCalendar(habit, context)
    + '<div class="habit-actions">'
    + (habit.archivedOn ? '' : action('Archive habit', 'habit:archive:' + habit.id, null, 'text-button'))
    + deleteButton + '</div></div>',
    habit.archivedOn || habit.deleting ? '' : action('Edit habit', 'habit:edit:' + habit.id, 'edit', 'text-button')) + '</div>';
}

function todayPage(entries) {
  return '<div class="hero-grid">' + focusCard() + quickCard() + '</div>' + metrics(entries)
    + '<div class="detail-grid"><div class="detail-stack">' + todayHabits() + panel('Activity log', entryRows(entries.slice(0, 6)),
      action('View history', 'page:history', 'arrow', 'text-button')) + '</div>'
    + '<div class="detail-stack">' + panel('Upcoming tasks', taskRows(tasksOrdered().filter((task) => !task.done).slice(0, 3)),
      action('View all', 'page:tasks', 'arrow', 'text-button')) + chart() + '</div></div>';
}

function sectionPage(entries) {
  if (page === 'habits') return habitsPage();
  if (page === 'tasks') return panel('Your tasks', taskRows(tasksOrdered()), action('New task', 'task:new', 'plus', 'button primary'));
  if (page === 'history') return '<div class="detail-grid">' + panel('Activity log', entryRows(entries)) + chart() + '</div>';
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
  for (const entry of filtered.filter((entry) => entry.mode === 'Quick set' && entry.reps)) {
    reps.set(entry.title, (reps.get(entry.title) || 0) + entry.reps * entry.sets);
  }
  if (reps.size) return '<div class="detail-grid">' + panel('Exercise log', entryRows(filtered), buttons)
    + panel('Quick-set totals', breakdown(reps, (amount) => amount + ' reps')) + '</div>';
  return panel('Exercise log', entryRows(filtered), buttons);
}

function breakdown(items, format) {
  if (!items.size) return '<p class="empty">No time logged in the past seven days.</p>';
  return '<dl class="breakdown">' + [...items].map(([label, value]) =>
    '<div><dt>' + escape(label) + '</dt><dd>' + escape(format(value)) + '</dd></div>').join('') + '</dl>';
}

function settingsPage() {
  const approval = deviceId && approvalStatus === 'missing'
    ? '<p>Check <code>syncDevices/' + escape(deviceId)
      + '</code> in Firestore. Its <code>workspace</code> field must be a string with the same value as your other approved browsers.</p>'
    : approvedWorkspace ? '<p>Workspace <code>' + escape(approvedWorkspace) + '</code></p>' : '';
  return '<div class="settings-grid">' + panel('Daily goals', '<p>Study ' + duration(data.goals.minutes) + ' · ' + number(data.goals.calories) + ' kcal · '
    + number(data.goals.protein) + ' g protein · ' + litres(data.goals.water) + ' L water</p>', action('Edit goals', 'goals', 'edit', 'text-button'))
    + panel('Sync', '<p>' + syncStatus + '</p>'
      + (deviceId ? '<p>Browser ID <code>' + escape(deviceId) + '</code></p>' : '') + approval
      + (syncError ? '<p role="alert">' + escape(syncError) + '</p>' : '')
      + (importError ? '<p role="status">' + escape(importError) + '</p>' : '')
      + '<div class="settings-actions">'
      + (firebaseConfig && (!remote || syncError) ? action('Retry sync', 'cloud:retry', null) : '')
      + (deviceId && !approvedWorkspace ? action('Copy browser ID', 'cloud:copy-id', null) : '')
      + action('Export JSON', 'export', 'download') + (data.demo ? action('Start fresh', 'fresh', null) : '') + '</div>')
    + panel('Reminders', '<p>Task alerts run while this website is open. System notifications depend on browser permission.</p>'
      + action('Enable notifications', 'notifications', 'bell')) + '</div>';
}

function render() {
  const current = page === 'today' ? 'Today' : pages.find(([key]) => key === page)?.[1] || 'Settings';
  const title = page === 'today' && day === dateKey() ? 'Today, ' + profile.name + '.' : current;
  const date = dateLabel(dayDate(page === 'habits' ? habitDay() : day));
  const entries = getEntries();
  root.innerHTML = sidebar() + '<div class="workspace">' + toolbar() + '<main id="main">'
    + '<div class="page-heading"><div><div class="date-label">' + escape(date) + '</div><h1>' + title + '</h1></div>'
    + (data.demo ? '<div class="sample-control"><span>Sample data</span>' + action('Start fresh', 'fresh', null, 'text-button') + '</div>' : '')
    + '</div>' + (firebaseConfig && page !== 'settings' && (syncError || !remote)
      ? '<div class="panel sync-notice"><span>' + (syncError ? 'Firebase sync needs attention.' : 'Entries stay in this browser until Firestore connects.')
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

function entryForm(kind, item) {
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
  } else {
    const trainingModes = ['Quick set', 'Gym', 'Calisthenics', 'Run'];
    fields = select('Training type', 'mode', trainingModes, item?.mode || 'Gym')
      + '<div class="field-pair" data-training="strength">'
      + numeric('Sets', 'sets', item?.sets || 1, { min: 1, step: 1 })
      + numeric('Reps per set', 'reps', item?.reps ?? '', { step: 1, required: false })
      + numeric('Weight (kg)', 'weight', item?.weight, { required: false })
      + numeric('Hold (sec)', 'hold', item?.hold, { required: false, step: 1 })
      + '</div><div class="field-pair" data-training="run">'
      + numeric('Distance (km)', 'distance', item?.distance, { min: 0.01 })
      + numeric('Minutes', 'minutes', item?.minutes, { min: 1, step: 1 }) + '</div>';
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
      } else {
        entry.mode = getText(values, 'mode');
        if (entry.mode === 'Run') {
          entry.distance = readNumber('distance');
          entry.minutes = readNumber('minutes');
        } else {
          for (const key of ['sets', 'reps', 'weight', 'hold']) entry[key] = readNumber(key);
          if (!entry.reps && !entry.hold) throw new Error('Enter reps or a hold duration.');
        }
      }
      await put('entries', entry);
      if (dateKey(at) !== day) pickDay(dateKey(at));
      notify(item ? 'Entry updated' : 'Entry logged');
    }, { removeItem: item ? () => remove('entries', item.id) : null });

  const form = editor.querySelector('form');
  if (kind === 'training') {
    const update = () => {
      for (const block of form.querySelectorAll('[data-training]')) {
        const active = block.dataset.training === (form.elements.mode.value === 'Run' ? 'run' : 'strength');
        block.hidden = !active;
        for (const input of block.querySelectorAll('input')) input.disabled = !active;
      }
    };
    form.elements.mode.addEventListener('change', update);
    update();
  }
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

function taskForm(task) {
  openForm(task ? 'Edit task' : 'New task',
    field('Task', 'title', task?.title, { required: true }) + field('Subject or project', 'subject', task?.subject)
    + field('Deadline', 'due', localInput(task?.due), { type: 'datetime-local' })
    + field('Remind me at', 'remind', localInput(task?.remind), { type: 'datetime-local' }),
    async (values) => {
      const due = getDate(values, 'due');
      const remind = getDate(values, 'remind');
      await put('tasks', { id: task?.id ?? uid(), title: getText(values, 'title'),
        subject: getText(values, 'subject'), due, remind, done: task?.done ?? false });
      notify(task ? 'Task updated' : 'Task added');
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
  openForm('Edit daily goals', numeric('Study minutes', 'minutes', data.goals.minutes, { step: 1, min: 1 })
    + numeric('Calories (kcal)', 'calories', data.goals.calories, { step: 1, min: 1 })
    + numeric('Protein (g)', 'protein', data.goals.protein, { min: 1 })
    + numeric('Water (L)', 'water', data.goals.water, { min: 0.001, step: 0.001 }), async (values) => {
    if (activating) throw new Error('Sync is getting ready. Try again in a moment.');
    const newGoals = Object.fromEntries(['minutes', 'calories', 'protein', 'water'].map((key) => [key, Number(values.get(key))]));
    if (remote) await remote.goals(newGoals);
    else { data.goals = newGoals; persist(); }
    notify('Daily goals saved');
  });
}

function habitForm(habit) {
  if (habitSyncError || habitsWaiting()) return notify(habitSyncError || 'Wait for habits to sync.');
  const schedule = habit?.versions.at(-1);
  const checked = schedule?.days ?? everyDay;
  const options = [...everyDay.slice(1), 0].map((day) =>
    '<label><input type="checkbox" name="habitDay" value="' + day + '"' + (checked.includes(day) ? ' checked' : '')
    + '><span>' + weekdays[day] + '</span></label>').join('');
  openForm(habit ? 'Edit habit' : 'New habit', field('Habit name', 'title', habit?.title, { required: true, placeholder: 'Practise Japanese' })
    + '<fieldset class="habit-weekdays"><legend>Scheduled days</legend>' + options + '</fieldset>'
    + select('How it counts', 'source', Object.values(sources), sources[schedule?.source || 'manual'])
    + '<div data-goal="study">' + numeric('Study minutes', 'studyGoal', schedule?.source === 'study' ? schedule.target : 120, { min: 1, step: 1 }) + '</div>'
    + '<div data-goal="water">' + numeric('Litres of water', 'waterGoal', schedule?.source === 'water' ? schedule.target : data.goals.water, { min: 0.001, step: 0.001 }) + '</div>'
    + (habit ? '<p class="empty">Schedule and target changes take effect tomorrow in India.</p>' : ''),
  async (values) => {
    const days = values.getAll('habitDay').map(Number).sort((a, b) => a - b);
    if (!days.length) throw new Error('Choose at least one scheduled day.');
    const source = Object.keys(sources).find((key) => sources[key] === values.get('source'));
    const target = source === 'study' || source === 'water' ? Number(values.get(source + 'Goal')) : 1;
    if (!Number.isFinite(target) || target <= 0) throw new Error('Enter a target greater than zero.');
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
      group.querySelector('input').disabled = group.hidden;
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
    notify('Check-in removed', () => put('habitChecks', check));
  } else {
    await put('habitChecks', check);
    checks.add(check.id);
    const { current } = habitStats(habit, today, checks, activity);
    const message = onDay === today && habitMilestones.includes(current)
      ? habit.title + ' · ' + current + ' scheduled days in a row!'
      : habit.title + ' completed';
    notify(message, () => remove('habitChecks', check.id));
  }
}

async function archiveHabit(habit) {
  if (!habit || habit.archivedOn || habit.deleting) return;
  await put('habits', { ...habit, archivedOn: habitDay() });
  notify('Habit archived', () => {
    if (data.habits.some((item) => item.id === habit.id && !item.deleting)) return put('habits', habit);
  });
}

function confirmHabitDeletion(habit) {
  if (!habit) return;
  openForm('Delete habit?', '<p>This permanently removes <strong>' + escape(habit.title)
    + '</strong> and its streak history. Your study, water, and workout logs stay in your activity history.</p>', async () => {
    if (activating) throw new Error('Sync is getting ready. Try again in a moment.');
    if (remote) {
      try {
        await remote.deleteHabit(habit.id);
      } catch (error) {
        if (error.code === 'permission-denied') throw new Error('Publish the latest Firestore rules before deleting habits.');
        throw error;
      }
    } else {
      data.habits = data.habits.filter((item) => item.id !== habit.id);
      data.habitChecks = data.habitChecks.filter((check) => check.habitId !== habit.id);
      persist();
    }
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
  page = destination;
  if (location.hash !== '#' + page) history.pushState(null, '', '#' + page);
  render();
}
window.addEventListener('hashchange', () => go(location.hash.slice(1)));
window.addEventListener('popstate', () => {
  profile = selectedProfile(location.search) ?? profile;
  document.title = 'StreakRaj · ' + profile.name;
  go(location.hash.slice(1));
});

function chooseProfile() {
  openForm('Switch profile', '<p class="empty">RAJ and RAJI use the same shared data.</p><div class="quick-menu">'
    + Object.values(profiles).map(({ id, name }) => action(name, 'choose-profile:' + id, 'switchProfile',
      'button' + (id === profile.id ? ' primary' : ''))).join('') + '</div>', null);
  editor.querySelector('.form-actions').hidden = true;
  editor.querySelector('.quick-menu').onclick = (event) => {
    const id = event.target.closest('[data-action]')?.dataset.action.split(':')[1];
    if (!Object.hasOwn(profiles, id)) return;
    profile = profiles[id];
    const url = new URL(location.href);
    url.searchParams.set('profile', id);
    history.replaceState(null, '', url);
    document.title = 'StreakRaj · ' + profile.name;
    editor.close();
    render();
    root.querySelector('.switch-profile')?.focus();
  };
}

function pickDay(next) {
  if (day === next) return;
  day = next;
  if (remote) {
    data.entries = [];
    watchEntries();
  }
  render();
}

async function exportData() {
  const snapshot = remote ? { ...data, ...await remote.export() } : data;
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'streakraj-' + dateKey() + '.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyBrowserLogs(destination, workspace, types) {
  const local = loadSharedLocal();
  const marker = 'streak.copied.' + firebaseConfig.projectId + '.' + workspace;
  let copied = new Set();
  try { copied = new Set(JSON.parse(localStorage.getItem(marker) || '[]')); }
  catch { /* The import also checks existing Firestore documents. */ }
  const keyFor = ({ type, item }) => type + '/' + item.id;
  const logs = types.flatMap((type) =>
    local[type].filter((item) => !item.id.startsWith('demo-')).map((item) => ({ type, item })))
    .filter((log) => !copied.has(keyFor(log)));
  if (!logs.length) return;
  await destination.copyMissing(logs);
  try {
    const latest = JSON.parse(localStorage.getItem(marker) || '[]');
    localStorage.setItem(marker, JSON.stringify([...new Set([...latest, ...logs.map(keyFor)])]));
  }
  catch { /* Browser storage may be unavailable. */ }
}

async function requestNotifications() {
  if (!('Notification' in window)) return notify('This browser does not offer system notifications here.');
  const permission = await Notification.requestPermission();
  notify(permission === 'granted' ? 'Notifications enabled for this browser.' : 'Reminders will appear inside the website.');
}

const notified = new Set();
const notificationWorker = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('./reminders.js').catch(() => null)
  : Promise.resolve(null);
navigator.serviceWorker?.addEventListener('message', (event) => {
  if (event.data === 'open-shared-tasks') go('tasks');
});

async function showSystemReminder(title, tag) {
  const worker = await notificationWorker;
  try {
    const heading = 'StreakRaj · ' + profile.name;
    if (worker?.active) await worker.showNotification(heading, { body: title, tag, data: { profile: profile.id } });
    else {
      const notice = new Notification(heading, { body: title, tag });
      notice.onclick = () => { window.focus(); go('tasks'); };
    }
  } catch { /* The in-page reminder remains available. */ }
}

function showDueReminders() {
  const now = Date.now();
  const due = data.tasks.filter((task) => !task.done && task.remind
    && task.remind <= now && now - task.remind <= 600000);
  for (const task of due) {
    const key = 'streak.reminded.' + task.id + '.' + task.remind;
    if (notified.has(key)) continue;
    notified.add(key);
    try {
      if (localStorage.getItem(key)) continue;
      localStorage.setItem(key, 'yes');
    } catch { /* The in-memory set limits repeats when storage is disabled. */ }
    notify('Reminder · ' + task.title);
    if ('Notification' in window && Notification.permission === 'granted') {
      showSystemReminder(task.title, key);
    }
  }
}

root.addEventListener('click', (event) => {
  const command = event.target.closest('[data-action]')?.dataset.action;
  if (!command) return;
  const [type, key, detail] = command.split(':');
  if (type === 'profile' && key === 'switch') return chooseProfile();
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
  if (type === 'page') return go(key);
  if (type === 'date') return pickDay(key === 'today' ? dateKey() : shiftDay(day, key === 'prev' ? -1 : 1));
  if (type === 'pick') return pickDay(key);
  if (type === 'edit') {
    const item = data.entries.find((entry) => entry.id === key);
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
      pickDay(dateKey());
      notify(entry.title + ' · ' + entry.reps + ' reps logged', () => remove('entries', entry.id));
    });
  }
  if (type === 'goals') goalForm();
  if (type === 'export') safe(exportData);
  if (type === 'notifications') safe(requestNotifications);
  if (type === 'cloud' && key === 'retry') safe(retrySync);
  if (type === 'cloud' && key === 'copy-id' && deviceId) safe(async () => {
    await navigator.clipboard.writeText(deviceId);
    notify('Browser ID copied');
  });
  if (type === 'fresh') {
    const previous = data;
    data = { ...data, demo: false, entries: data.entries.filter((entry) => !entry.id.startsWith('demo-')),
      tasks: data.tasks.filter((task) => !task.id.startsWith('demo-')) };
    persist();
    notify('Sample data removed', () => {
      data.entries.push(...previous.entries.filter((entry) => entry.id.startsWith('demo-')));
      data.tasks.push(...previous.tasks.filter((task) => task.id.startsWith('demo-')));
      data.demo = true;
      persist();
    });
  }
  if (type === 'add') {
    openForm('Quick add', '<div class="quick-menu">'
      + action('Study session', 'choose:study', 'study') + action('Exercise', 'choose:training', 'training')
      + action('Food', 'choose:food', 'food') + action('Task', 'choose:tasks', 'tasks')
      + action('Water', 'choose:water', 'water') + '</div>', null);
    editor.querySelector('.form-actions').hidden = true;
    editor.querySelector('.quick-menu').onclick = (event) => {
      const kind = event.target.closest('button')?.dataset.action.split(':')[1];
      if (kind === 'tasks') taskForm();
      else if (kind) entryForm(kind);
    };
  }
});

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
  const display = document.querySelector('#timer-display');
  if (display) display.textContent = clock(elapsed(data.timer));
}

window.addEventListener('storage', (event) => {
  if (!remote && event.key === storageKey) { data = loadSharedLocal(); render(); }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { tick(); showDueReminders(); }
});

go(location.hash.slice(1));
setInterval(tick, 1000);
setInterval(showDueReminders, 10000);
if (firebaseConfig) {
  safe(startSync);
  window.addEventListener('online', () => {
    if (approvalStatus === 'checking' || syncError || syncStatus === 'Waiting for Firestore'
        || syncStatus === 'Changes waiting to sync') safe(retrySync);
    else if (remote && importError) safe(importLocalChanges);
  });
}
