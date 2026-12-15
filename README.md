# StreakRaj

StreakRaj tracks study sessions, workouts, nutrition, water, tasks, and habits. Use **Continue with Google** on any device. Each approved Google account syncs its own records.

## Set up Google sign-in

1. In **Firebase → Authentication → Sign-in method**, enable **Google** and select the project's support email. Under **Authentication → Settings → Authorized domains**, add `streakraj.vercel.app` and any exact preview or custom domain you will use.
2. In Vercel, keep the Firebase web config variables and set **`FIREBASE_ADMIN_CREDENTIALS`** as a sensitive server environment variable. Use service-account JSON for the same Firebase project with permission to verify Firebase Authentication users and read and write Firestore. In your local checkout, install dependencies with Node.js 22 and `npm install`. Use a private service-account JSON file with Firestore read and write access for local setup and migration.

   ```zsh
   export FIREBASE_PROJECT_ID="your-firebase-project-id"
   export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/your-service-account.json"
   ```

3. Approve the exact Google email each person will choose at sign-in. Supply two different addresses. The setup script can be rerun with the same emails and refuses to replace an existing binding.

   ```zsh
   read 'STREAKRAJ_RAJ_EMAIL?Google email for RAJ: '
   read 'STREAKRAJ_RAJI_EMAIL?Google email for RAJI: '
   export STREAKRAJ_RAJ_EMAIL STREAKRAJ_RAJI_EMAIL
   npm run accounts:setup
   unset STREAKRAJ_RAJ_EMAIL STREAKRAJ_RAJI_EMAIL
   ```

RAJ can approve another Google email via **Admin → Create user**. The new user chooses that Google account and starts with an empty dashboard. For existing extra accounts created by the old username version, an operator must match each Google email to its existing Firestore account ID before granting it access.

## Move the old data

If records are already under `accounts/streakraj-initial-raj` and `accounts/streakraj-initial-raji`, the Google sign-in setup grants access to those same paths. If your records still use the old browser-ID workspace, run the migration before switching the live app. Use the workspace value from the old app's **Settings → Sync**. If the old app had data saved only in a browser, export it first and pass the file as `--raj-json` or `--raji-json` to both commands below. For a raw backup from the old site, the browser's Local Storage values are `streak.dashboard.v1` for RAJ and `streak.dashboard.v1.raji` for RAJI.

1. Generate a dry-run report. This reads the source data without writing to Firebase.

   ```sh
   npm run --silent accounts:migrate -- --workspace streak > streakraj-legacy-review.json
   ```

2. If `unresolved` is above zero, edit the `owner` values under `review`. Choose `"raj"`, `"raji"`, or `"keep-in-legacy"` for each record. The report includes the record title or identifier and any available time. If you suspect mixing despite a missing merge marker, add `--review-raj` to both commands. The script leaves identifiable duplicated RAJI records and records without a matching habit in legacy storage.
3. When no one is editing the old app, apply the reviewed plan. The command saves a private JSON backup before writing, never overwrites destination documents, and keeps the old Firestore data for recovery. If an interrupted run needs retrying, keep the same review and source data and use a new backup filename.

   ```sh
   npm run accounts:migrate -- --workspace streak --review streakraj-legacy-review.json \
     --backup streakraj-legacy-backup.json --apply
   ```

## Deploy and verify

1. Deploy the updated site to a Vercel Preview. The included build command copies the app to `dist/` and includes the server endpoint under `/api/create-user`.
2. Publish the new `firestore.rules` for the intended project. This retires browser-ID access to the old workspace and allows only provisioned users to read and write under their own account ID. The old live app stops syncing at this point, so do this as part of the deployment cutover.
3. Sign in to the preview as RAJ and RAJI separately. Check existing records and goals. On two browsers, sign in to the same account, add an entry, and confirm it syncs. Then sign in as the other account and confirm the entry is absent. Confirm that only RAJ can create a user and that an unapproved Google email cannot open a dashboard.
4. Promote the deployment after verification. The old data stays in Firestore and is available to the project owner for backup or review.

### Vercel variables

| Variable | Value |
| --- | --- |
| `FIREBASE_API_KEY` | Firebase web config `apiKey` |
| `FIREBASE_AUTH_DOMAIN` | Firebase web config `authDomain` |
| `FIREBASE_PROJECT_ID` | Firebase web config `projectId` |
| `FIREBASE_APP_ID` | Firebase web config `appId` |
| `FIREBASE_ADMIN_CREDENTIALS` | Server-only service-account JSON for the same Firebase project |

The build only publishes the four web config fields. The Admin credential stays out of the browser and repository. The two setup emails are needed only when running the local setup command. An open dashboard keeps an in-memory Firestore cache. Wait for pending changes to sync before closing the page.
