export let session;

export function setSession(connection, email, grant) {
  session = { connection, email, accountId: grant.accountId, displayName: grant.displayName, admin: grant.admin === true };
}

export function clearSession() {
  session = undefined;
}
