import { icon } from './icons.js';
import { firebaseConfig } from './config.js';
import { connect } from './cloud.js';
import { blank, loadLocal, storageKey, dateKey, shiftDay, localInput, clock, elapsed, duration, totals, normalizeGoals, entryType, quickSets } from './model.js';

const root = document.querySelector('#app');
const editor = document.querySelector('#editor');
const toast = document.querySelector('#toast');
const pages = [
  ['today', 'Today'], ['study', 'Study'], ['training', 'Training'],
  ['food', 'Nutrition'], ['tasks', 'Tasks'], ['history', 'History'],
];
const foods = {
  'Protein oats · 100 g': [350, 26],
  'Plant protein shake · 1 serving': [140, 26],
};
let data = loadLocal();
let page = 'today';
let day = dateKey();
let deviceId;
let cloud;
let approvedWorkspace;
let activeWorkspace;
let stopApproval;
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
  render();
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
    render();
  });
}

async function put(type, item) {
  if (activating) throw new Error('Sync is getting ready. Try again in a moment.');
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
  if (remote) data = loadLocal();
  remote = undefined;
  activeWorkspace = undefined;
}

async function startSync() {
  if (connecting || activating) return;
  stopApproval?.();
  stopWorkspace();
  approvedWorkspace = undefined;
  connecting = true;
  syncError = '';
  syncStatus = 'Connecting to Firestore';
  render();
  try {
    cloud ??= await connect(firebaseConfig);
    deviceId = await cloud.browserId();
    stopApproval = cloud.watchApproval(deviceId, (workspace, metadata) => {
      if (!workspace && metadata.fromCache) return;
      if (activeWorkspace !== workspace) stopWorkspace();
      approvedWorkspace = typeof workspace === 'string' && workspace && !workspace.includes('/') ? workspace : undefined;
      if (!approvedWorkspace) {
        syncError = '';
        syncStatus = 'Waiting for browser approval';
        render();
        return;
      }
      safe(activateWorkspace);
    }, showSyncError);
  } catch (error) {
    showSyncError(error);
  } finally {
    connecting = false;
  }
}

async function activateWorkspace() {
  const workspace = approvedWorkspace;
  if (!workspace || activeWorkspace === workspace || activating) return;
  if (data.timer) {
    syncStatus = 'Finish your current study session to start syncing';
    render();
    return;
  }
  activating = true;
  syncError = '';
  syncStatus = 'Preparing Firestore sync';
  render();
  try {
    const destination = cloud.forWorkspace(workspace, showSyncError);
    await copyBrowserLogs(destination, workspace);
    if (approvedWorkspace !== workspace) return;
    remote = destination;
    activeWorkspace = workspace;
    data = blank();
    watchEntries();
    subscriptions = [
      remote.watch('tasks', (tasks) => { data.tasks = tasks; render(); }),
      remote.watchValue('timer', (value) => { data.timer = value ?? null; render(); }),
      remote.watchValue('goals', (value) => { data.goals = normalizeGoals(value); render(); }),
    ];
  } catch (error) {
    showSyncError(error);
  } finally {
    activating = false;
    render();
    if (approvedWorkspace && approvedWorkspace !== workspace) safe(activateWorkspace);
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
    + '<div class="profile"><div class="avatar">S</div><div><strong>Suraj</strong><small>'
    + (syncError ? 'Sync error' : syncStatus) + '</small></div></div></div></aside>';
}

function toolbar() {
  const today = day === dateKey();
  return '<header class="topbar"><span class="breadcrumb">Workspace <span>/</span> <strong>'
    + (pages.find(([key]) => key === page)?.[1] || 'Settings') + '</strong></span>'
    + '<div class="toolbar-actions"><div class="day-picker">'
    + iconButton('Previous day', 'date:prev', 'left') + action(today ? 'Today' : shortDate(dayDate(day)), 'date:today', 'calendar', 'date-current', 'title="Jump to today"')
    + iconButton('Next day', 'date:next', 'right') + '</div>'
    + action('Quick add', 'add', 'plus', 'button primary') + '</div></header>';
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

function todayPage(entries) {
  return '<div class="hero-grid">' + focusCard() + quickCard() + '</div>' + metrics(entries)
    + '<div class="detail-grid">' + panel('Activity log', entryRows(entries.slice(0, 6)),
      action('View history', 'page:history', 'arrow', 'text-button'))
    + '<div class="detail-stack">' + panel('Upcoming tasks', taskRows(tasksOrdered().filter((task) => !task.done).slice(0, 3)),
      action('View all', 'page:tasks', 'arrow', 'text-button')) + chart() + '</div></div>';
}

function sectionPage(entries) {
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
  const approval = deviceId && !approvedWorkspace
    ? '<p>Add a Firestore document at <code>syncDevices/' + escape(deviceId)
      + '</code> with a string field <code>workspace</code>. Use the same value on every browser.</p>' : '';
  return '<div class="settings-grid">' + panel('Daily goals', '<p>Study ' + duration(data.goals.minutes) + ' · ' + number(data.goals.calories) + ' kcal · '
    + number(data.goals.protein) + ' g protein · ' + litres(data.goals.water) + ' L water</p>', action('Edit goals', 'goals', 'edit', 'text-button'))
    + panel('Sync', '<p>' + syncStatus + '</p>'
      + (deviceId ? '<p>Browser ID <code>' + escape(deviceId) + '</code></p>' : '') + approval
      + (syncError ? '<p role="alert">' + escape(syncError) + '</p>' : '')
      + '<div class="settings-actions">'
      + (firebaseConfig && (!remote || syncError) ? action('Retry sync', 'cloud:retry', null) : '')
      + action('Export JSON', 'export', 'download') + (data.demo ? action('Start fresh', 'fresh', null) : '') + '</div>')
    + panel('Reminders', '<p>Task alerts run while this website is open. System notifications depend on browser permission.</p>'
      + action('Enable notifications', 'notifications', 'bell')) + '</div>';
}

function render() {
  const current = page === 'today' ? 'Today' : pages.find(([key]) => key === page)?.[1] || 'Settings';
  const title = page === 'today' && day === dateKey() ? 'Today, Suraj.' : current;
  const date = dateLabel(dayDate(day));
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

function openForm(title, body, save, { removeItem, startTask, submit = 'Save' } = {}) {
  const isOpen = editor.open;
  editor.innerHTML = '<form><div class="dialog-top"><h2>' + title + '</h2>'
    + iconButton('Close', 'close', 'close') + '</div><div class="form-fields">' + body
    + '</div><p class="form-feedback" role="alert"></p><div class="form-actions">'
    + (removeItem ? action('Delete', 'delete', null, 'button danger') : '')
    + (startTask ? action('Start study', 'task-study', 'play') : '')
    + '<button class="button primary" type="submit">' + submit + '</button></div></form>';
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
window.addEventListener('popstate', () => go(location.hash.slice(1)));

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

async function copyBrowserLogs(destination, workspace) {
  const local = loadLocal();
  const marker = 'streak.copied.' + firebaseConfig.projectId + '.' + workspace;
  let copied = new Set();
  try { copied = new Set(JSON.parse(localStorage.getItem(marker) || '[]')); }
  catch { /* The import also checks existing Firestore documents. */ }
  const keyFor = ({ type, item }) => type + '/' + item.id;
  const logs = ['entries', 'tasks'].flatMap((type) =>
    local[type].filter((item) => !item.id.startsWith('demo-')).map((item) => ({ type, item })))
    .filter((log) => !copied.has(keyFor(log)));
  if (!logs.length) return;
  await destination.copyMissing(logs);
  for (const log of logs) copied.add(keyFor(log));
  try { localStorage.setItem(marker, JSON.stringify([...copied])); }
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

async function showSystemReminder(title, tag) {
  const worker = await notificationWorker;
  try {
    if (worker?.active) await worker.showNotification('StreakRaj reminder', { body: title, tag });
    else new Notification('StreakRaj reminder', { body: title, tag });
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
  const [type, key] = command.split(':');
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
  if (type === 'cloud' && key === 'retry') safe(startSync);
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
  const display = document.querySelector('#timer-display');
  if (display) display.textContent = clock(elapsed(data.timer));
}

window.addEventListener('storage', (event) => {
  if (!remote && event.key === storageKey) { data = loadLocal(); render(); }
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
    if (!remote && syncError) safe(startSync);
  });
}
