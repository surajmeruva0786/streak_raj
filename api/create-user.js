import { randomUUID } from 'node:crypto';
import { normalizeGoogleEmail, validateDisplayName, verifiedGoogleEmail } from '../public/accounts.js';

function reply(status, data) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function createUserHandler(getServices) {
  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, { error: 'Use POST to create an account.' });
    const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return reply(401, { error: 'Sign in first.' });

    let services;
    try {
      services = await getServices();
    } catch {
      return reply(503, { error: 'Account creation is unavailable. Check the server configuration.' });
    }
    const { auth, db } = services;

    let caller;
    try {
      caller = await auth.verifyIdToken(token, true);
    } catch {
      return reply(401, { error: 'Sign in again to continue.' });
    }
    const callerEmail = verifiedGoogleEmail(caller.firebase?.sign_in_provider, caller);
    if (!callerEmail) return reply(403, { error: 'Sign in with an approved Google account.' });

    let email, displayName;
    try {
      if (Number(request.headers.get('content-length')) > 4096) return reply(413, { error: 'Request is too large.' });
      const text = await request.text();
      if (text.length > 4096) return reply(413, { error: 'Request is too large.' });
      const body = JSON.parse(text);
      email = normalizeGoogleEmail(body?.email);
      displayName = validateDisplayName(body?.displayName);
    } catch (error) {
      return reply(400, { error: error instanceof SyntaxError ? 'Enter a Google email and display name.' : error.message });
    }

    try {
      const allowed = await db.runTransaction(async (transaction) => {
        const admin = await transaction.get(db.doc('googleAccess/' + callerEmail));
        if (admin.data()?.admin !== true) return false;
        transaction.create(db.doc('googleAccess/' + email), { accountId: randomUUID(), displayName, admin: false });
        return true;
      });
      if (!allowed) return reply(403, { error: 'Only an admin can create accounts.' });
      return reply(201, { email });
    } catch (error) {
      if (error.code === 6 || error.code === 'already-exists') {
        return reply(409, { error: 'This Google email already has access.' });
      }
      return reply(503, { error: 'Access could not be approved. Try again.' });
    }
  };
}

export default {
  fetch: createUserHandler(async () => {
    const { firebaseAdmin } = await import('../scripts/firebase-admin.mjs');
    return firebaseAdmin({ requireServerKey: true });
  }),
};
