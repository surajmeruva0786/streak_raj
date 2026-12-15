import assert from 'node:assert/strict';
import test from 'node:test';
import { createUserHandler } from '../api/create-user.js';
import { normalizeGoogleEmail, verifiedGoogleEmail } from '../public/accounts.js';
import { buildMigration } from '../scripts/migration-plan.mjs';
import { migrationAccountIds, provisionInitialAccounts } from '../scripts/provision-account.mjs';

function testDatabase(initial = {}) {
  const docs = new Map(Object.entries(initial));
  const snapshot = (path) => ({ exists: docs.has(path), data: () => docs.get(path) });
  return {
    docs,
    doc: (path) => ({ path, get: async () => snapshot(path) }),
    async runTransaction(run) {
      const pending = new Map();
      const result = await run({
        get: ({ path }) => snapshot(path),
        create({ path }, value) {
          if (docs.has(path)) throw Object.assign(new Error('Already exists'), { code: 6 });
          pending.set(path, value);
        },
      });
      for (const [path, value] of pending) docs.set(path, value);
      return result;
    },
  };
}

test('only verified Google emails are accepted as sign-in identities', () => {
  assert.equal(normalizeGoogleEmail(' RAJ+tracker@Example.test '), 'raj+tracker@example.test');
  assert.throws(() => normalizeGoogleEmail('someone/else@example.test'));
  const claims = { email: 'RAJI@example.test', email_verified: true };
  assert.equal(verifiedGoogleEmail('google.com', claims), 'raji@example.test');
  assert.equal(verifiedGoogleEmail('password', claims), null);
  assert.equal(verifiedGoogleEmail('google.com', { ...claims, email_verified: false }), null);
});

test('setup preserves the two original data paths and guards against account reassignment', async () => {
  const db = testDatabase();
  const env = { STREAKRAJ_RAJ_EMAIL: 'raj@example.test', STREAKRAJ_RAJI_EMAIL: 'raji@example.test' };
  await assert.rejects(provisionInitialAccounts(db, { ...env, STREAKRAJ_RAJI_EMAIL: 'RAJ@example.test' }), /different/);
  assert.equal(db.docs.size, 0);
  await provisionInitialAccounts(db, env);
  await provisionInitialAccounts(db, env);
  assert.deepEqual(await migrationAccountIds(db), { raj: 'streakraj-initial-raj', raji: 'streakraj-initial-raji' });
  assert.equal(db.docs.get('googleAccess/raj@example.test').admin, true);
  assert.equal(db.docs.get('googleAccess/raji@example.test').admin, false);
  await assert.rejects(provisionInitialAccounts(db, { ...env, STREAKRAJ_RAJ_EMAIL: 'other@example.test' }), /conflicts/);
  assert.equal(db.docs.has('googleAccess/other@example.test'), false);
});

test('only an approved admin can grant access and new users start in separate standard accounts', async () => {
  const db = testDatabase({
    'googleAccess/admin@example.test': { admin: true },
    'googleAccess/member@example.test': { admin: false },
  });
  const auth = {
    async verifyIdToken(token, checkRevoked) {
      assert.equal(checkRevoked, true);
      if (token === 'expired') throw new Error('Expired');
      return {
        email: (['password', 'unverified'].includes(token) ? 'admin' : token) + '@example.test',
        email_verified: token !== 'unverified',
        firebase: { sign_in_provider: token === 'password' ? 'password' : 'google.com' },
        streakAdmin: true,
      };
    },
  };
  const api = createUserHandler(async () => ({ auth, db }));
  const request = (token, email = 'New_User@example.test') => new Request('https://example.com/api/create-user', {
    method: 'POST',
    headers: token ? { authorization: 'Bearer ' + token } : {},
    body: JSON.stringify({ email, displayName: 'New User', admin: true, accountId: 'override' }),
  });
  assert.equal((await api(request())).status, 401);
  assert.equal((await api(request('expired'))).status, 401);
  for (const token of ['member', 'unknown', 'password', 'unverified']) {
    assert.equal((await api(request(token))).status, 403);
  }
  assert.equal(db.docs.size, 2);

  const response = await api(request('admin'));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { email: 'new_user@example.test' });
  const created = db.docs.get('googleAccess/new_user@example.test');
  assert.match(created.accountId, /^[a-f0-9-]{36}$/);
  assert.equal(created.displayName, 'New User');
  assert.equal(created.admin, false);
  assert.equal((await api(request('admin', 'new_user@example.test'))).status, 409);
  assert.equal(db.docs.get('googleAccess/new_user@example.test').accountId, created.accountId);
});

test('records in an unmixed workspace keep their original profile', () => {
  const plan = buildMigration({
    raj: [{ collection: 'entries', id: 'his-entry', data: { id: 'his-entry' } }],
    raji: [{ collection: 'entries', id: 'her-entry', data: { id: 'her-entry' } }],
  });
  assert.deepEqual(plan.records.map(({ owner, id }) => [owner, id]), [['raji', 'her-entry'], ['raj', 'his-entry']]);
  assert.deepEqual(plan.review, {});
});

test('mixed records are withheld until reviewed and known duplicates stay in legacy', () => {
  const entry = (id) => ({ collection: 'entries', id, data: { id, title: id } });
  const sources = {
    raj: [
      { collection: 'settings', id: 'goals', data: { value: { minutes: 60 }, rajiMerged: true } },
      entry('duplicate'), entry('uncertain'),
    ],
    raji: [entry('duplicate')],
  };
  const draft = buildMigration(sources);
  assert.equal(draft.review['entries/uncertain'].owner, null);
  assert.deepEqual(draft.records.map(({ owner, id }) => [owner, id]), [['raji', 'duplicate']]);
  const reviewed = buildMigration(sources, {
    'entries/uncertain': { owner: 'raji' },
    'settings/goals': { owner: 'raj' },
  });
  assert.deepEqual(reviewed.records.map(({ owner, id }) => [owner, id]), [
    ['raji', 'duplicate'], ['raj', 'goals'], ['raji', 'uncertain'],
  ]);
  assert.deepEqual(reviewed.records.find(({ id }) => id === 'goals').data, { value: { minutes: 60 } });
  assert.equal(reviewed.keptInLegacy[0].key, 'entries/duplicate');
});
