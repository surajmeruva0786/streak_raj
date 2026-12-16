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

The build only publishes the four web config fields. An open dashboard keeps an in-memory Firestore cache. Wait for pending changes to sync before closing the page.


## Optional Groq integration

1. In Firestore → Rules, publish the complete `firestore.rules`. This adds the account's own `settings/ai` and `settings/reports` documents to the existing settings permissions.
2. In Vercel → Project Settings → Environment Variables, add `GROQ_API_KEY` from the Groq console to the deployment environment. Keep the existing Firebase variables, including `FIREBASE_PROJECT_ID`. No admin credentials are required. Use a Groq organisation on the free plan.
3. Redeploy the repository including `api/ai.js`. Serving only the static build omits the API.
4. Sign in and open Settings → AI preferences. Try Quick add → Smart log with “10 push-ups, 1 litre water and 5,000 steps”. Check the editable preview before approving. Try Record voice on HTTPS and allow microphone access. The transcript is editable before submitting a request.

AI starts only on request. The Vercel function checks a Google Firebase ID token and forwards the message and selected context to Groq. This can include titles, progress, preferences, summaries and recent conversation turns. Voice sends up to 45 seconds of audio for transcription. The app keeps chat and cached answers in memory for the session. Saving a report keeps the latest version for that end date and range, up to 24 reports per account. Smart logs use a single Firestore batch after approval. Step totals replace the selected day's count.

The guard allows six requests per user per minute per warm function instance. It resets on cold starts and is independent across instances. The Groq account quota is shared. There is no paid fallback. Normal tracking works without Groq. A time range wider than the active view can require extra Firestore reads. Reports compare equal-length periods. Month to date runs from the first of the selected month through the selected date. Study hours reflect log timestamps, and task completion reflects current status.
