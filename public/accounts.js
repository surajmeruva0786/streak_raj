const emailPattern = /^[a-z0-9.!#$%&'*+=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

export function normalizeGoogleEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !emailPattern.test(email)) throw new Error('Enter a valid Google account email.');
  return email;
}

export function verifiedGoogleEmail(provider, claims) {
  if (provider !== 'google.com' || claims.email_verified !== true) return null;
  try { return normalizeGoogleEmail(claims.email); }
  catch { return null; }
}
