export let session;

export function setSession(connection, email, account) {
  session = { connection, email, accountId: account.accountId, displayName: account.displayName };
}

export function clearSession() {
  session = undefined;
}
