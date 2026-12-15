import { normalizeGoogleEmail } from '../public/accounts.js';

export const initialAccounts = [
  { username: 'raj', accountId: 'streakraj-initial-raj', displayName: 'RAJ', admin: true, emailVariable: 'STREAKRAJ_RAJ_EMAIL' },
  { username: 'raji', accountId: 'streakraj-initial-raji', displayName: 'RAJI', admin: false, emailVariable: 'STREAKRAJ_RAJI_EMAIL' },
];

export async function provisionInitialAccounts(db, env) {
  const accounts = initialAccounts.map((account) => {
    const value = env[account.emailVariable];
    if (!value) throw new Error('Set ' + account.emailVariable + ' to the Google email for ' + account.displayName + '.');
    return { ...account, email: normalizeGoogleEmail(value) };
  });
  if (accounts[0].email === accounts[1].email) throw new Error('Choose different Google emails for RAJ and RAJI.');

  await db.runTransaction(async (transaction) => {
    const bindings = await Promise.all(accounts.map(async ({ email, accountId, displayName, admin }) => {
      const owner = db.doc('initialGoogleOwners/' + accountId);
      const access = db.doc('googleAccess/' + email);
      const [existingOwner, existingAccess] = await Promise.all([transaction.get(owner), transaction.get(access)]);
      const expected = { accountId, displayName, admin };
      const grant = existingAccess.data();
      if ((existingOwner.exists && existingOwner.data().email !== email)
          || (grant && Object.keys(expected).some((key) => grant[key] !== expected[key]))) {
        throw new Error('Existing access for ' + displayName + ' conflicts with the requested setup. Review it in Firestore.');
      }
      return { owner, access, expected, email, existingOwner, existingAccess };
    }));
    for (const { owner, access, expected, email, existingOwner, existingAccess } of bindings) {
      if (!existingOwner.exists) transaction.create(owner, { email });
      if (!existingAccess.exists) transaction.create(access, expected);
    }
  });
}

export async function migrationAccountIds(db) {
  const bindings = await Promise.all(initialAccounts.map(async ({ username, accountId }) => {
    const owner = (await db.doc('initialGoogleOwners/' + accountId).get()).data();
    const grant = owner && (await db.doc('googleAccess/' + owner.email).get()).data();
    if (grant?.accountId !== accountId) throw new Error('Run Google account setup before migrating.');
    return [username, accountId];
  }));
  return Object.fromEntries(bindings);
}
