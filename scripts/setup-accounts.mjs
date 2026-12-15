import { firebaseAdmin } from './firebase-admin.mjs';
import { provisionInitialAccounts } from './provision-account.mjs';

try {
  const { db } = firebaseAdmin();
  await provisionInitialAccounts(db, process.env);
  console.log('RAJ and RAJI can now sign in with their approved Google accounts.');
} catch (error) {
  console.error('Account setup failed:', error.code || error.message);
  process.exitCode = 1;
}
