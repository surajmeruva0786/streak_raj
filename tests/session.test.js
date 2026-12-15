import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

test('Google sign-in uses the approved data path and clears data at sign-out', async () => {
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
      FIREBASE_ADMIN_CREDENTIALS: 'server-only-value', STREAKRAJ_RAJ_EMAIL: 'bootstrap-only-value',
    } });
    assert.equal(build.status, 0, build.stderr);
    const config = readFileSync(join(fixture, 'dist', 'config.js'), 'utf8');
    assert.match(config, /test-project/);
    assert.doesNotMatch(config, /server-only-value|bootstrap-only-value/);

    const firestoreCalls = [];
    globalThis.fakeSDK = {
      initializeApp() {}, getAuth() {}, initializeFirestore() {}, memoryLocalCache() {},
      GoogleAuthProvider: class {
        setCustomParameters(parameters) { assert.equal(parameters.prompt, 'select_account'); }
      },
      signInWithPopup: (_auth, provider) => { assert.ok(provider instanceof globalThis.fakeSDK.GoogleAuthProvider); },
      getDocFromServer: (path) => ({ data: () => path }),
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
    assert.equal(await connected.getAccess('raji@example.test'), 'googleAccess/raji@example.test');
    for (const uid of ['raj-uid', 'raji-uid']) {
      const adapter = connected.forAccount(uid, () => {});
      adapter.watchEntries(1, 2, () => {});
      await adapter.put('entries', { id: 'same-id' });
    }
    assert.deepEqual(firestoreCalls, [
      ['watch', 'accounts/raj-uid/entries'], ['write', 'accounts/raj-uid/entries/same-id'],
      ['watch', 'accounts/raji-uid/entries'], ['write', 'accounts/raji-uid/entries/same-id'],
    ]);

    writeFileSync(join(site, 'config.js'), 'export const firebaseConfig = {};');
    writeFileSync(join(site, 'cloud.js'), 'export const connect = async () => globalThis.browser;');
    const browserCalls = [];
    let onSession;
    globalThis.browser = {
      watchSession(cb) { onSession = cb; },
      async signIn() {}, async signOut() { browserCalls.push('signOut'); },
      async getAccess(email) {
        browserCalls.push(email);
        if (email === 'raji@example.test') {
          return { accountId: 'streakraj-initial-raji', displayName: 'RAJI', admin: false };
        }
      },
      forAccount(uid) {
        browserCalls.push(uid);
        return {
          watchEntries(_a, _b, cb) { cb([], { fromCache: false }); return () => {}; },
          watch() { return () => {}; }, watchValue() { return () => {}; },
        };
      },
    };
    const generic = { textContent: '', close() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} };
    const root = {
      ...generic, innerHTML: '', replaceChildren() { this.innerHTML = ''; },
      classList: { add() {}, remove() {} },
      querySelector(selector) { return selector === 'form' ? { addEventListener() {} } : generic; },
    };
    globalThis.document = { querySelector: (key) => key === '#app' ? root : generic, addEventListener() {} };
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
      uid, getIdTokenResult: async () => ({ signInProvider, claims: { email, email_verified: true } }),
    });
    await onSession(user('old-uid', 'raji@example.test', 'password'));
    assert.deepEqual(browserCalls, ['signOut']);
    await onSession(user('not-provisioned', 'unknown@example.test'));
    assert.deepEqual(browserCalls, ['signOut', 'unknown@example.test', 'signOut']);
    await onSession(user('raji-google-uid', 'RAJI@example.test'));
    await new Promise(setImmediate);
    assert.match(root.innerHTML, /Today, RAJI/);
    assert.doesNotMatch(root.innerHTML, /data-action="page:admin"|Create user/);
    assert.deepEqual(browserCalls, ['signOut', 'unknown@example.test', 'signOut', 'raji@example.test', 'streakraj-initial-raji']);
    await onSession(null);
    assert.equal(root.innerHTML, '');
    assert.deepEqual(browserCalls, ['signOut', 'unknown@example.test', 'signOut', 'raji@example.test', 'streakraj-initial-raji', 'reload']);
  } finally {
    globalThis.setTimeout = oldTimeout;
    globalThis.setInterval = oldInterval;
    rmSync(fixture, { recursive: true, force: true });
  }
});
