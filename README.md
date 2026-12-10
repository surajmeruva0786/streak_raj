# Streak

A desktop-first personal dashboard for study, training, nutrition, and tasks. The same interface adapts to a phone.

## Vercel

Import this repository into Vercel at the repository root. The checked-in configuration serves `public/` with no dependency installation or build command. The website opens with labeled sample data. **Start fresh** removes the sample rows while keeping entries you logged.

## Firebase Spark

1. Create a Spark project and a Firestore database in production mode. Enable Google sign-in in Authentication.
2. Register a Firebase web app and paste its **public web config** into `public/config.js`. Add your Vercel hostname under Authentication → Settings → Authorized domains.
3. Deploy to Vercel and sign in once. Copy your user UID from Firebase Authentication → Users. Replace `REPLACE_WITH_YOUR_FIREBASE_UID` in `firestore.rules` and publish the rules. You can deploy rules with `firebase deploy --only firestore:rules --project YOUR_PROJECT_ID` or paste them into the Firestore rules editor.
4. Open **Settings → Sign in with Google** on each device. Signed-in data is stored in Firestore. Existing browser-local entries stay in the browser and can be exported from Settings.

The public web app config can go in client code. Keep service-account keys and Groq API keys out of the repository and browser.

## First release

- Timestamp-based study timer with start, pause, resume, and finish. It survives reloads and uses a Firestore transaction for cross-device timer changes after Firebase is configured.
- One-tap push-ups and squats, manual gym and calisthenics sets, manual runs, daily totals, and editable entries.
- Tasks with deadlines and separate reminder times. This release checks reminders while the website is open. Background push delivery and Groq meal drafting are pending.
- Editable food logs with calorie and macro fields, a seven-day study view, and JSON export.
