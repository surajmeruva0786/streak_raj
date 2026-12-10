# Streak

A desktop-first personal dashboard for study, training, nutrition, and tasks. The same interface adapts to a phone.

## Vercel

Import this repository into Vercel at the repository root. The checked-in build command copies `public/` into `dist/` and generates the browser's Firebase configuration from Vercel environment variables. The build requires no package installation. If every Firebase variable is absent, the site still works in browser-only mode with labeled sample data. **Start fresh** removes the sample rows while keeping entries you logged.

## Firebase Spark

1. Create a Spark project and a Firestore database in production mode. Enable Google sign-in in Authentication.
2. Register a Firebase web app. In Vercel, open **Settings → Environment Variables** and add the four values below to **Production**. Select **Preview** too if you want Firebase in preview deployments. In Firebase, add each Vercel hostname you sign in from under **Authentication → Settings → Authorized domains**.
3. Deploy or redeploy on Vercel so the build picks up the environment variables. Sign in once and copy your user UID from **Firebase Authentication → Users**. In the Firebase Firestore rules editor, paste the contents of `firestore.rules`, replace `REPLACE_WITH_YOUR_FIREBASE_UID` with your UID there, and publish. If you deploy rules with the Firebase CLI, make the same substitution in the rules file before deploying.
4. Open **Settings → Sign in with Google** on each device. **Account & sync** shows whether Firestore is connected, along with your UID and any access error. If you saved logs before signing in, use **Copy browser logs to Firestore**. This copies entries and tasks from that browser, skipping samples and items whose IDs already exist in Firestore.

| Vercel variable | Field in Firebase web app config |
| --- | --- |
| `FIREBASE_API_KEY` | `apiKey` |
| `FIREBASE_AUTH_DOMAIN` | `authDomain` |
| `FIREBASE_PROJECT_ID` | `projectId` |
| `FIREBASE_APP_ID` | `appId` |

Use the values from **Firebase Project settings → Your apps → SDK setup and configuration**. These four Firebase web values are public and will be visible in the browser. Firestore rules enforce data access. Store private server keys separately from the web configuration.

## First release

- Timestamp-based study timer with start, pause, resume, and finish. It survives reloads and uses a Firestore transaction for cross-device timer changes after Firebase is configured.
- One-tap push-ups and squats, manual gym and calisthenics sets, manual runs, daily totals, and editable entries.
- Tasks with deadlines and separate reminder times. This release checks reminders while the website is open. Background push delivery and Groq meal drafting are pending.
- Editable food logs with calories and protein, a seven-day study view, and JSON export.
