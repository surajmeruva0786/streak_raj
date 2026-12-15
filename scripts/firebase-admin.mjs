import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export function firebaseAdmin({ requireServerKey = false } = {}) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID to your Firebase project.');

  const raw = process.env.FIREBASE_ADMIN_CREDENTIALS;
  if (requireServerKey && !raw) throw new Error('Admin credentials are missing.');
  let key;
  try { key = raw ? JSON.parse(raw) : null; }
  catch { throw new Error('FIREBASE_ADMIN_CREDENTIALS must be service-account JSON.'); }
  if (key && key.project_id !== projectId) throw new Error('Admin credentials are for a different Firebase project.');

  const app = getApps()[0] ?? initializeApp({
    projectId,
    credential: key ? cert(key) : applicationDefault(),
  });
  return { auth: getAuth(app), db: getFirestore(app) };
}
