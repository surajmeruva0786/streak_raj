import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeGoogleEmail, verifiedGoogleEmail } from '../public/accounts.js';
import { buildMigration } from '../scripts/migration-plan.mjs';

test('only verified Google emails are accepted as sign-in identities', () => {
  assert.equal(normalizeGoogleEmail(' RAJ+tracker@Example.test '), 'raj+tracker@example.test');
  assert.throws(() => normalizeGoogleEmail('someone/else@example.test'));
  const claims = { email: 'RAJI@example.test', email_verified: true };
  assert.equal(verifiedGoogleEmail('google.com', claims), 'raji@example.test');
  assert.equal(verifiedGoogleEmail('password', claims), null);
  assert.equal(verifiedGoogleEmail('google.com', { ...claims, email_verified: false }), null);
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
