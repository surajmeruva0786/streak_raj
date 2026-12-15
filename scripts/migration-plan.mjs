export const recordCollections = ['entries', 'tasks', 'habits', 'habitChecks', 'habitDeletions', 'settings'];

export function buildMigration(sources, review = {}, forceReview = false) {
  const byKey = ({ collection, id }) => collection + '/' + id;
  const eligible = ({ collection, id }) => !id.startsWith('demo-')
    && (collection !== 'settings' || ['goals', 'timer'].includes(id));
  const clean = (record) => record.collection === 'settings'
    ? { ...record, data: { value: record.data.value ?? null } } : record;
  const raj = sources.raj.filter(eligible);
  const raji = sources.raji.filter(eligible);
  const goals = raj.find((record) => byKey(record) === 'settings/goals')?.data;
  const mixed = forceReview || goals?.rajiMerged || goals?.rajiRecovery || sources.rajLocalMerged;
  const raJiKeys = new Set(raji.filter(({ collection }) => collection !== 'settings').map(byKey));
  const excluded = goals?.rajiRecovery?.ids ?? {};
  const rajiTimer = raji.find((record) => byKey(record) === 'settings/timer')?.data.value?.id;
  const reviewNeeded = {};
  const planned = new Map();
  const keptInLegacy = [];
  const add = (owner, record) => {
    const key = owner + '/' + byKey(record);
    if (planned.has(key)) throw new Error('Two records would be assigned to ' + key + '. Keep one in legacy storage.');
    planned.set(key, { owner, ...clean(record) });
  };

  for (const record of raji) add('raji', record);
  for (const record of raj) {
    const key = byKey(record);
    if (mixed && (raJiKeys.has(key) || excluded[record.collection]?.includes(record.id)
      || (key === 'settings/timer' && record.data.value?.id && record.data.value.id === (goals?.rajiRecovery?.timerId ?? rajiTimer)))) {
      keptInLegacy.push({ key, reason: 'Identifiable RAJI copy' });
      continue;
    }
    if (!mixed) {
      add('raj', record);
      continue;
    }
    const owner = review[key]?.owner;
    if (owner !== undefined && owner !== null && !['raj', 'raji', 'keep-in-legacy'].includes(owner)) {
      throw new Error('Invalid review decision for ' + key + '.');
    }
    reviewNeeded[key] = {
      title: record.data.title ?? record.data.value?.title ?? record.data.habitId ?? record.id,
      at: record.data.at ?? record.data.day ?? null,
      owner: owner ?? null,
    };
    if (owner === 'raj' || owner === 'raji') add(owner, record);
    if (owner === 'keep-in-legacy') keptInLegacy.push({ key, reason: 'Kept by review' });
  }

  const records = [...planned.values()].filter((record) => {
    if (record.collection !== 'habitChecks') return true;
    const parent = planned.get(record.owner + '/habits/' + record.data.habitId);
    if (parent && !parent.data.deleting) return true;
    keptInLegacy.push({ key: record.owner + '/' + byKey(record), reason: 'Matching habit is missing or being deleted' });
    return false;
  });
  return { records, review: reviewNeeded, keptInLegacy };
}
