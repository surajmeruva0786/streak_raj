import { verifiedGoogleEmail } from './accounts.js';
import { connect } from './cloud.js';
import { firebaseConfig } from './config.js';
import { icon } from './icons.js';
import { clearSession, session, setSession } from './session.js';

const root = document.querySelector('#app');
const theme = document.querySelector('meta[name="theme-color"]');
const brand = '<div class="profile-chooser-brand"><span class="brand-mark">' + icon('logo', 16)
  + '</span><span>streakraj<span class="brand-period">.</span></span></div>';
const signInErrors = {
  'auth/popup-blocked': 'Allow pop-ups for this site and try again.',
  'auth/popup-closed-by-user': 'The Google sign-in window was closed. Try again to continue.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your connection and try again.',
  'auth/operation-not-allowed': 'Enable Google sign-in in Firebase Authentication and try again.',
  'auth/unauthorized-domain': 'Add this site’s domain to Firebase Authentication’s authorized domains.',
  'auth/account-exists-with-different-credential': 'This email uses a different sign-in method in Firebase. Contact the site owner for help.',
};
let dashboardUid;
let sessionVersion = 0;
let notice = '';

function showLogin(status, connection) {
  root.classList.add('profile-home');
  theme?.setAttribute('content', '#151123');
  root.innerHTML = '<main class="profile-chooser login-screen">' + brand + '<h1>Sign in</h1>'
    + (connection ? '<div class="login-form"><button type="button" class="button primary">Continue with Google</button>'
      + '<p role="alert"></p></div>' : '<p role="status"></p>')
    + '</main>';
  const feedback = root.querySelector('[role]');
  feedback.textContent = status;
  const button = root.querySelector('button');
  button?.addEventListener('click', async () => {
    button.disabled = true;
    feedback.textContent = '';
    notice = '';
    try {
      await connection.signIn();
    } catch (error) {
      feedback.textContent = signInErrors[error.code] || 'Google sign-in failed. Try again.';
    } finally {
      button.disabled = false;
    }
  });
}

async function clearDashboard() {
  clearSession();
  document.querySelector('#coach')?.close();
  document.querySelector('#coach')?.replaceChildren();
  root.replaceChildren();
  document.querySelector('#editor')?.close();
  document.querySelector('#editor')?.replaceChildren();
  document.querySelector('#toast')?.replaceChildren();
  if ('caches' in window) {
    await caches.open('streak-alerts').then(cache => cache.delete('/alert-owner')).catch(() => {});
  }
  location.reload();
}

if (!firebaseConfig) showLogin('Firebase is not configured for this deployment.');
else {
  showLogin('Checking your session…');
  try {
    const connection = await connect(firebaseConfig);
    connection.watchSession(async (user) => {
      const version = ++sessionVersion;
      if (dashboardUid && dashboardUid !== user?.uid) return clearDashboard();
      if (!user) return showLogin(notice, connection);
      if (!dashboardUid) showLogin('Checking account access…');
      try {
        const { signInProvider, claims } = await user.getIdTokenResult();
        if (version !== sessionVersion) return;
        const email = verifiedGoogleEmail(signInProvider, claims);
        if (!email) {
          notice = 'Sign in with a verified Google account.';
          await connection.signOut();
          return;
        }
        const linked = await connection.getLinkedAccount(email);
        if (version !== sessionVersion) return;
        const account = linked ?? { accountId: 'google-' + user.uid, displayName: user.displayName || email.split('@')[0] };
        if (dashboardUid) {
          if (session.accountId !== account.accountId || session.email !== email
              || session.displayName !== account.displayName) clearDashboard();
          return;
        }
        dashboardUid = user.uid;
        setSession(connection, email, account);
        document.title = 'StreakRaj · ' + account.displayName;
        root.replaceChildren();
        root.classList.remove('profile-home');
        theme?.setAttribute('content', '#f7f6fa');
        const url = new URL(location.href);
        if (url.searchParams.has('profile')) {
          url.searchParams.delete('profile');
          history.replaceState(null, '', url);
        }
        await import('./app.js');
      } catch {
        if (version === sessionVersion && !dashboardUid) {
          showLogin('Could not check your account access. Refresh and try again.', connection);
        }
      }
    }, () => { if (dashboardUid) clearDashboard(); else showLogin('Could not restore your session.', connection); });
  } catch {
    showLogin('Could not connect to Firebase. Refresh and try again.');
  }
}
