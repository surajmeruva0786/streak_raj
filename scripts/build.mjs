import { cpSync, rmSync, writeFileSync } from 'node:fs';

const publicFields = {
  FIREBASE_API_KEY: 'apiKey',
  FIREBASE_AUTH_DOMAIN: 'authDomain',
  FIREBASE_PROJECT_ID: 'projectId',
  FIREBASE_APP_ID: 'appId',
};

const config = {};
const missing = [];
for (const [variable, field] of Object.entries(publicFields)) {
  const value = process.env[variable]?.trim();
  if (value) config[field] = value;
  else missing.push(variable);
}

const configured = Object.keys(config).length > 0;
if (configured && missing.length > 0) {
  throw new Error('Incomplete Firebase web configuration. Set: ' + missing.join(', '));
}

const source = new URL('../public/', import.meta.url);
const output = new URL('../dist/', import.meta.url);
rmSync(output, { recursive: true, force: true });
cpSync(source, output, { recursive: true });
writeFileSync(
  new URL('config.js', output),
  'export const firebaseConfig = ' + JSON.stringify(configured ? config : null, null, 2) + ';\nexport const pushKey = ' + JSON.stringify(process.env.VAPID_PUBLIC_KEY?.trim() || '') + ';\n',
);
