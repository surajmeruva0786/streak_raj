import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { habitDay, everyDay } from '../public/habits.js';
import { dateKey, stepTotalId } from '../public/model.js';

for (const { email, displayName, accountId } of [
  { email: 'RAJ@example.test', displayName: 'New User', accountId: 'google-google-uid' },
  { email: 'raji@example.test', displayName: 'New User', accountId: 'google-google-uid' },
  { email: 'new@example.test', displayName: 'New User', accountId: 'google-google-uid' },
  { email: 'linked@example.test', displayName: 'Linked User', accountId: 'existing-account' },
]) {
  test('Google sign-in for ' + email + ' opens ' + accountId + ' and clears data at sign-out', async () => {
    const fixture = mkdtempSync(join(tmpdir(), 'streak-account-test-'));
    const oldTimeout = globalThis.setTimeout;
    const oldInterval = globalThis.setInterval;
    try {
      const site = join(fixture, 'public');
      cpSync('public', site, { recursive: true });
      cpSync('scripts', join(fixture, 'scripts'), { recursive: true });
      const build = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: fixture, encoding: 'utf8', env: {
        ...process.env, FIREBASE_API_KEY: 'web-key', FIREBASE_AUTH_DOMAIN: 'example.test',
        FIREBASE_PROJECT_ID: 'test-project', FIREBASE_APP_ID: 'test-app',
        GROQ_API_KEY: 'groq-test-only', FIREBASE_ADMIN_CREDENTIALS: 'server-only-value', STREAKRAJ_RAJ_EMAIL: 'bootstrap-only-value',
      } });
      assert.equal(build.status, 0, build.stderr);
      const config = readFileSync(join(fixture, 'dist', 'config.js'), 'utf8');
      assert.match(config, /test-project/);
      assert.doesNotMatch(config, /groq-test-only|server-only-value|bootstrap-only-value/);

      const firestoreCalls = [];
      const links = {
        'googleAccess/raj@example.test': { accountId: 'streakraj-initial-raj', displayName: 'RAJ' },
        'googleAccess/raji@example.test': { accountId: 'streakraj-initial-raji', displayName: 'RAJI' },
        'googleAccess/linked@example.test': { accountId: 'existing-account', displayName: 'Linked User' },
      };
      globalThis.fakeSDK = {
        initializeApp() {}, getAuth() {}, initializeFirestore() {}, memoryLocalCache() {},
        GoogleAuthProvider: class {
          setCustomParameters(parameters) { assert.equal(parameters.prompt, 'select_account'); }
        },
        signInWithPopup: (_auth, provider) => { assert.ok(provider instanceof globalThis.fakeSDK.GoogleAuthProvider); },
        getDocFromServer: (path) => ({ data: () => links[path] }),
        doc: (_db, ...path) => path.join('/'), collection: (_db, ...path) => path.join('/'),
        where() {}, query: (path) => path,
        onSnapshot: (path) => { firestoreCalls.push(['watch', path]); return () => {}; },
        setDoc: (path) => { firestoreCalls.push(['write', path]); },
      };
      const cloudSource = readFileSync('public/cloud.js', 'utf8').replace(
        /const \[app, auth, firestore\] = await Promise\.all\(\[[\s\S]*?\]\);/,
        'const app = globalThis.fakeSDK, auth = app, firestore = app;',
      );
      writeFileSync(join(site, 'cloud-smoke.js'), cloudSource);
      const connected = await (await import(pathToFileURL(join(site, 'cloud-smoke.js')))).connect({});
      await connected.signIn();
      assert.equal(await connected.getLinkedAccount('raji@example.test'), undefined);
      for (const uid of ['raj-uid', 'raji-uid']) {
        const adapter = connected.forAccount(uid, () => {});
        adapter.watchEntries(1, 2, () => {});
        await adapter.put('entries', { id: 'same-id' });
      }
      assert.deepEqual(firestoreCalls, [
        ['watch', 'accounts/raj-uid/entries'], ['write', 'accounts/raj-uid/entries/same-id'],
        ['watch', 'accounts/raji-uid/entries'], ['write', 'accounts/raji-uid/entries/same-id'],
      ]);

      writeFileSync(join(site, 'config.js'), 'export const firebaseConfig = {}; export const pushKey = "";');
      writeFileSync(join(site, 'cloud.js'), 'export const connect = async () => globalThis.browser;');
      const browserCalls = [];
      const today = habitDay();
      const steps = [
        { id: 'steps-1', title: 'Steps', kind: 'steps', steps: 3000, at: Date.now() },
        { id: 'steps-2', title: 'Steps', kind: 'steps', steps: 1250, at: Date.now() },
      ];
      const exercises = [
        { id: 'push', title: 'Push-ups', kind: 'training', mode: 'Quick set', sets: 1, reps: 10, at: Date.now() },
        { id: 'squat', title: 'Squats', kind: 'training', mode: 'Gym', sets: 2, reps: 12, at: Date.now() },
      ];
      const priorGoals = { minutes: 210, calories: 1900, protein: 80, water: 3 };
      let deliverEntries;
      let deliverGoals, failAI, deliverAI;
      const stepWrites = [];
      const goalWrites = [];
      const collections = {
        personalGoals: [{ id: 'goal-1', title: 'Finish operating systems', progress: 40, nextStep: 'Review paging', deadline: today }],
        habits: [{ id: 'habit-1', title: 'Read for ten minutes', versions: [{ from: today, source: 'manual', target: 1, days: everyDay }] }],
        habitChecks: [{ id: 'habit-1_' + today, habitId: 'habit-1', day: today }],
      };
      let onSession;
      globalThis.browser = {
        watchSession(cb) { onSession = cb; },
        async signIn() {}, async signOut() { browserCalls.push('signOut'); },
        async getLinkedAccount(email) {
          browserCalls.push(email);
          return connected.getLinkedAccount(email);
        },
        forAccount(uid) {
          browserCalls.push(uid);
          return {
            watchEntries(_a, _b, cb) { deliverEntries = cb; cb([...steps, ...exercises], { fromCache: false }); return () => {}; },
            async put(type, entry) {
              assert.equal(type, 'entries');
              stepWrites.push(entry);
              deliverEntries([...steps, ...exercises, entry], { fromCache: false });
            },
            watch(type, cb) { cb(collections[type] ?? []); return () => {}; },
            watchValue(key, cb, error) {
              if (key === 'ai') { failAI = error; deliverAI = cb; }
              if (key === 'goals') { deliverGoals = cb; cb(priorGoals); }
              return () => {};
            },
            async goals(value) { goalWrites.push(value); deliverGoals(value); },
          };
        },
      };
      const generic = { textContent: '', close() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} };
      let submitEditor;
      const editor = {
        ...generic, innerHTML: '', showModal() {},
        addEventListener(type, cb) { if (type === 'submit') submitEditor = cb; },
        querySelector() { return generic; },
      };
      let dashboardClick;
      const root = {
        ...generic, innerHTML: '', replaceChildren() { this.innerHTML = ''; },
        classList: { add() {}, remove() {} },
        addEventListener(_type, cb) { dashboardClick = cb; },
        querySelector(selector) { return selector === 'form' ? { addEventListener() {} } : generic; },
      };
      globalThis.document = { querySelector: (key) => key === '#app' ? root : key === '#editor' ? editor : generic, addEventListener() {} };
      globalThis.window = { addEventListener() {} };
      globalThis.location = { href: 'https://example.test/?profile=raj#admin', hash: '#admin', reload() { browserCalls.push('reload'); } };
      globalThis.history = { replaceState() {}, pushState() {} };
      globalThis.setInterval = () => {};
      globalThis.setTimeout = () => {};
      await import(pathToFileURL(join(site, 'main.js')));
      await onSession(null);
      assert.match(root.innerHTML, /Continue with Google/);
      assert.deepEqual(browserCalls, []);
      const user = (uid, email, signInProvider = 'google.com') => ({
        uid, displayName: 'New User', getIdTokenResult: async () => ({ signInProvider, claims: { email, email_verified: true } }),
      });
      await onSession(user('old-uid', 'raji@example.test', 'password'));
      assert.deepEqual(browserCalls, ['signOut']);
      await onSession(user('google-uid', email));
      await new Promise(setImmediate);
      assert.ok(root.innerHTML.includes('Today, ' + displayName));
      assert.doesNotMatch(root.innerHTML, /data-action="page:admin"|Create user/);
      assert.match(root.innerHTML, /Goal for today[\s\S]*Finish operating systems[\s\S]*Due today/);
      assert.match(root.innerHTML, /Read for ten minutes[\s\S]*scheduled day in a row/);
      assert.match(root.innerHTML, /data-action="entry:steps"/);
      assert.match(root.innerHTML, /4,250/);
      assert.match(root.innerHTML, /data-ai="ask"[^>]*>✦ Ask AI<.*Quick add/);
      failAI();
      assert.match(root.innerHTML, /data-ai="ask"/);
      dashboardClick({ target:{ closest:()=>({dataset:{ai:'ask'}}) } });
      assert.match(editor.innerHTML, /Enable for this tab/);
      deliverAI({enabled:'Off'});
      dashboardClick({ target:{ closest:()=>({dataset:{ai:'ask'}}) } });
      assert.match(editor.innerHTML, /Turn AI on/);
      deliverAI({enabled:'On'});
      assert.equal(root.innerHTML.match(/data-ai=/g).length,1);
      assert.match(root.innerHTML, /Push-ups<\/div><div class="metric-value">10 <em>reps<\/em>/);
      assert.match(root.innerHTML, /Squats<\/div><div class="metric-value">24 <em>reps<\/em>/);
      assert.doesNotMatch(root.innerHTML, /Training<\/div><div class="metric-value">/);
      const goTo = (page) => dashboardClick({ target: { closest: () => ({ dataset: { action: 'page:' + page } }) } });
      assert.match(root.innerHTML, /streak-badge earned[\s\S]*1 day/);
      goTo('habits');
      assert.match(root.innerHTML, /Your habits[\s\S]*streak-badge earned[\s\S]*1 day/);
      assert.doesNotMatch(root.innerHTML, /streak-warning/);
      goTo('history');
      assert.match(root.innerHTML, /4,250 total steps/);
      assert.doesNotMatch(root.innerHTML, /1,250 steps/);
      goTo('training');
      assert.match(root.innerHTML, /Progress · 30 days[\s\S]*Max 12 reps/);
      assert.match(root.innerHTML, /Step log[\s\S]*4,250 total steps/);
      const openStepEditor = () => dashboardClick({
        target: { closest: () => ({ dataset: { action: 'entry:steps' } }) },
      });
      for (const [previous, next] of [[4250, 6300], [6300, 6000], [6000, 0]]) {
        openStepEditor();
        assert.match(editor.innerHTML, new RegExp('name="steps" type="number" value="' + previous + '"'));
        const OldFormData = globalThis.FormData;
        try {
          globalThis.FormData = class { get() { return String(next); } };
          submitEditor({ preventDefault() {}, target: {} });
          await new Promise(setImmediate);
        } finally {
          globalThis.FormData = OldFormData;
        }
        assert.ok(root.innerHTML.includes(next.toLocaleString('en-IN') + ' total steps'));
      }
      assert.deepEqual(stepWrites.map(({ id, steps }) => [id, steps]),
        [6300, 6000, 0].map((count) => [stepTotalId(dateKey()), count]));
      goTo('goals');
      assert.match(root.innerHTML, /Your goals[\s\S]*Review paging[\s\S]*Mark complete/);
      assert.doesNotMatch(root.innerHTML, /data-ai="goal"/);
      goTo('settings');
      assert.match(root.innerHTML, /Turn AI off/);
      assert.match(root.innerHTML, /1,900 kcal[\s\S]*10,000 steps · 10 push-ups · 10 squats/);
      dashboardClick({ target: { closest: () => ({ dataset: { action: 'goals' } }) } });
      for (const [name, value] of [['steps', 10000], ['pushUps', 10], ['squats', 10]]) {
        assert.ok(editor.innerHTML.includes('name="' + name + '" type="number" value="' + value + '"'));
      }
      const updatedGoals = { ...priorGoals, steps: 12500, pushUps: 25, squats: 30 };
      const OldFormData = globalThis.FormData;
      try {
        globalThis.FormData = class { get(key) { return String(updatedGoals[key]); } };
        submitEditor({ preventDefault() {}, target: {} });
        await new Promise(setImmediate);
      } finally {
        globalThis.FormData = OldFormData;
      }
      assert.deepEqual(goalWrites, [updatedGoals]);
      assert.match(root.innerHTML, /12,500 steps · 25 push-ups · 30 squats/);
      goTo('today');
      assert.match(root.innerHTML, /10 <em>reps<\/em><\/div><div class="metric-sub">Goal 25/);
      assert.match(root.innerHTML, /24 <em>reps<\/em><\/div><div class="metric-sub">Goal 30/);
      assert.match(root.innerHTML, /Goal 12,500/);
      goTo('analysis');
      assert.doesNotMatch(root.innerHTML, /data-ai="report"/);
      assert.match(root.innerHTML, /Activity trends[\s\S]*Day breakdown[\s\S]*Deadlines in this period/);
      dashboardClick({ target: { closest: () => ({ dataset: { action: 'analysis:metric:squats' } }) } });
      assert.match(root.innerHTML, /Squats by day/);
      dashboardClick({ target: { closest: () => ({ dataset: { action: 'analysis:range:30' } }) } });
      assert.match(root.innerHTML, /preceding 30 days/);

      assert.deepEqual(browserCalls, ['signOut', email.toLowerCase(), accountId]);
      await onSession(null);
      assert.equal(root.innerHTML, '');
      assert.deepEqual(browserCalls, ['signOut', email.toLowerCase(), accountId, 'reload']);
    } finally {
      globalThis.setTimeout = oldTimeout;
      globalThis.setInterval = oldInterval;
      rmSync(fixture, { recursive: true, force: true });
    }
  });
}
