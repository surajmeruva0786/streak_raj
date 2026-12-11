# StreakRaj

A desktop-first personal dashboard for study, training, nutrition, water intake, and tasks. The same interface adapts to a phone.

## Vercel

Import this repository into Vercel at the repository root. The checked-in build command copies `public/` into `dist/` and generates the browser's Firebase configuration from Vercel environment variables. The build requires no package installation. If every Firebase variable is absent, the site works in browser-only mode. On a fresh browser, RAJ can start with labeled sample data and RAJI starts empty. **Start fresh** removes the sample rows while keeping entries you logged.

The home URL opens the **RAJ / RAJI** profile chooser. Click the profile name in the dashboard header to switch. RAJ keeps the original browser storage and Firestore records. RAJI has separate browser storage and Firestore records, including a separate study timer. Publish the latest Firestore rules before deploying the two-profile version. Both profiles use the same Vercel variables and workspace approvals. Any approved browser can open either profile.

## Firebase Spark

1. Create a Spark project and a Firestore database in production mode. In **Authentication → Sign-in method**, enable **Anonymous**. StreakRaj creates a browser identity in the background.
2. Register a Firebase web app. In Vercel, open **Settings → Environment Variables** and add the four values below to **Production**. Select **Preview** too if you want Firebase in preview deployments. Redeploy after changing the variables.
3. In the Firestore **Rules** tab, publish the contents of `firestore.rules`.
4. Open **Settings → Sync** in each browser and copy its **Browser ID**. In Firestore's **Data** tab, create a document in the `syncDevices` collection with that Browser ID as its document ID. Add a string field named `workspace` with value `streak`. Approve each browser with the same workspace value. If you already have Firestore logs under `users/<old UID>`, use that old UID as the workspace value to keep those logs.

Approved browsers sync automatically whenever the site is open and connected. The app copies earlier browser-only entries and tasks on first connection, skipping sample data and existing document IDs. Clearing browser data or moving to a new browser profile requires a new approval. To revoke access from a browser, delete its document from `syncDevices` in the Firebase console.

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
- Editable food and water logs, daily goals for calories, protein, and water, a seven-day study view, and JSON export.
- Habits with scheduled weekdays, manual check-ins or automatic completion from study, water, and gym logs, current and best streaks, and editable monthly history. Habit days reset at midnight in India. Publish the updated `firestore.rules` for habit sync, then reload the app. Existing approved browsers use the same workspace.
- **Habits → Delete habit** removes a habit and its check-ins after confirmation. Linked study, water, and workout entries stay in the activity history. Publish the latest Firestore rules to enable deletion on synced devices.
