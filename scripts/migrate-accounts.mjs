import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { firebaseAdmin } from './firebase-admin.mjs';
import { buildMigration, recordCollections } from './migration-plan.mjs';
import { initialAccounts, migrationAccountIds } from './provision-account.mjs';

async function migrate() {
  const { values: options } = parseArgs({ options: {
    workspace: { type: 'string', default: 'streak' },
    review: { type: 'string' }, apply: { type: 'boolean' }, backup: { type: 'string' },
    'review-raj': { type: 'boolean' }, 'raj-json': { type: 'string' }, 'raji-json': { type: 'string' },
  } });
  const workspace = options.workspace;
  if (!workspace || workspace.includes('/') || workspace === '.' || workspace === '..') throw new Error('Enter a valid old workspace ID.');
  if (options.apply && !options.backup) throw new Error('Pass --backup FILE when applying the migration.');

  const { db } = firebaseAdmin();
  const loadRecords = async (root) => (await Promise.all(recordCollections.map(async (collection) => {
    const snapshot = await db.collection(root + '/' + collection).get();
    return snapshot.docs.map((doc) => ({ collection, id: doc.id, data: doc.data() }));
  }))).flat();
  const root = 'users/' + workspace;
  const [raj, raji] = await Promise.all([loadRecords(root), loadRecords(root + '/profiles/raji')]);
  const sources = { raj, raji };
  const browserBackups = {};

  for (const owner of ['raj', 'raji']) {
    const file = options[owner + '-json'];
    if (!file) continue;
    const backup = JSON.parse(await readFile(file, 'utf8'));
    browserBackups[owner] = backup;
    if (owner === 'raj') sources.rajLocalMerged = backup.rajiLogsMerged === true;
    const known = new Set(sources[owner].map(({ collection, id }) => collection + '/' + id));
    const local = ['entries', 'tasks', 'habits', 'habitChecks'].flatMap((collection) => (backup[collection] ?? [])
      .map((data) => ({ collection, id: data.id, data })));
    for (const id of ['goals', 'timer']) {
      if (backup[id]) local.push({ collection: 'settings', id, data: { value: backup[id] } });
    }
    for (const record of local) {
      if (typeof record.id !== 'string' || !record.id || record.id.includes('/') || ['.', '..'].includes(record.id)) {
        throw new Error('The ' + owner + ' browser export contains an invalid record ID.');
      }
      const key = record.collection + '/' + record.id;
      if (!known.has(key)) sources[owner].push(record);
      known.add(key);
    }
  }

  const review = options.review ? JSON.parse(await readFile(options.review, 'utf8')).review : {};
  if (!review || typeof review !== 'object' || Array.isArray(review)) throw new Error('The review file needs a review object.');
  const plan = buildMigration(sources, review, options['review-raj']);
  const unresolved = Object.values(plan.review).filter(({ owner }) => !owner).length;
  const counts = Object.fromEntries(initialAccounts.map(({ username }) =>
    [username, plan.records.filter(({ owner }) => owner === username).length]));
  if (!options.apply) {
    console.log(JSON.stringify({ counts, unresolved, review: plan.review, keptInLegacy: plan.keptInLegacy }, null, 2));
    return;
  }
  if (unresolved) throw new Error('Review all ' + unresolved + ' records with uncertain ownership before applying.');

  const accountIds = await migrationAccountIds(db);

  await writeFile(options.backup, JSON.stringify({ workspace, sources, browserBackups, review: plan.review }, null, 2), {
    flag: 'wx', mode: 0o600,
  });
  const run = db.doc('accountMigrations/' + createHash('sha256').update(workspace).digest('hex'));
  const hash = createHash('sha256').update(JSON.stringify(plan.records)).digest('hex');
  const started = await db.runTransaction(async (transaction) => {
    const prior = (await transaction.get(run)).data();
    if (prior?.finishedAt) return false;
    if (prior && prior.hash !== hash) throw new Error('The migration changed since it started. Restore the original review and source before retrying.');
    if (!prior) transaction.create(run, { hash, startedAt: Date.now() });
    return true;
  });
  if (!started) {
    console.log('This workspace has already been migrated.');
    return;
  }

  let copied = 0;
  for (let offset = 0; offset < plan.records.length; offset += 100) {
    const batch = plan.records.slice(offset, offset + 100);
    const refs = batch.map(({ owner, collection, id }) => db.doc('accounts/' + accountIds[owner] + '/' + collection + '/' + id));
    copied += await db.runTransaction(async (transaction) => {
      if ((await transaction.get(run)).data()?.finishedAt) return 0;
      const existing = await transaction.getAll(...refs);
      let count = 0;
      for (const [index, snapshot] of existing.entries()) {
        if (snapshot.exists) continue;
        transaction.create(refs[index], batch[index].data);
        count += 1;
      }
      return count;
    });
  }
  await run.update({ finishedAt: Date.now(), counts });
  console.log(JSON.stringify({ copied, counts, keptInLegacy: plan.keptInLegacy.length, backup: options.backup }));
}

migrate().catch((error) => {
  console.error('Migration failed:', error.code || error.message);
  process.exitCode = 1;
});
