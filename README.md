# StreakRaj

StreakRaj tracks study sessions, workouts, nutrition, water, steps, tasks, personal goals, and habits. Use **Continue with Google** on any device. A new Google sign-in opens a private dashboard automatically. The same Google account opens the same records on every device.

## Set up Google sign-in

In **Firebase → Authentication → Sign-in method**, enable **Google** and select the project's support email. Under **Authentication → Settings → Authorized domains**, add `streakraj.vercel.app` and any preview or custom domain you use.

## Deploy and sign in

1. Publish `firestore.rules` in Firebase and deploy the updated site to Vercel. The rules allow personal goals and step entries to sync to each account.
2. Open the site, choose **Continue with Google**, and select your Gmail. Your first sign-in opens an empty dashboard. Sign in with the same Gmail on other devices to see the same records.

The old RAJ and RAJI dashboards are retired. The site opens the Gmail dashboard even if that email had an old RAJ or RAJI link. Archived records are still available to the project owner in Firestore.

### Vercel variables

| Variable | Value |
| --- | --- |
| `FIREBASE_API_KEY` | Firebase web config `apiKey` |
| `FIREBASE_AUTH_DOMAIN` | Firebase web config `authDomain` |
| `FIREBASE_PROJECT_ID` | Firebase web config `projectId` |
| `FIREBASE_APP_ID` | Firebase web config `appId` |

The build only publishes the four web config fields. Vercel needs only these web config variables. An open dashboard keeps an in-memory Firestore cache. Wait for pending changes to sync before closing the page.
