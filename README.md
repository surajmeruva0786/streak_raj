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

The build publishes Firebase web settings and the optional public push key. Keep all other credentials server-side. Wait for pending changes to sync before closing the page.

## Training

Choose **Training → Log exercise**. Enter one exercise or drill per log. Add rows for each set or round. New rows copy the previous row so you only need to change what differed. Save after an exercise or edit the entry between sets. Unsubmitted rows live only in the open form.

- **Gym and Calisthenics** accept load in kg, reps, hold seconds and notes. Leave weight empty for bodyweight. Enter added weight for weighted calisthenics. Volume sums entered kg × reps, excluding bodyweight and static holds.
- **MMA** tracks drill, seconds per round, optional effort from 1 to 10 and technique notes. The default round is 180 seconds.
- **Progress** groups the 30 days ending on the selected date by training type and exercise name. Use separate names for machine variants. Expand an exercise to compare days or repeat the latest log. The best weight, reps and hold are independent records within this window.
- **Analysis** compares 7 or 30 days with the preceding period. Older uniform-set entries still work without migration.

## Ask Streak

Set GROQ_API_KEY on Vercel and redeploy with api/ai.js. The same **Ask** button opens a read-only assistant throughout the app. Enter submits and Shift+Enter inserts a new line. Closing clears the follow-up context. Turn the assistant off in Settings.

The API checks a verified Google Firebase token. On submission Groq receives the question, up to two previous exchanges, saved preferences and summaries including recent exercises, goals, habits, nutrition and open task titles. Raw exercise notes are excluded. The usual window is seven days ending on the selected date. Monthly questions and general recaps use 30 days. The comparison period can require additional Firestore reads. A local summary is available if a recap request fails. The API allows six requests per user per minute on each warm instance.

## Reminders

Choose **Tasks → New task → Remind me at**. A deadline alone does not send an alert. Completed or deleted tasks are skipped. While the dashboard is open it checks every ten seconds and on return to the tab. It catches reminders up to ten minutes late.

Open **Settings → Reminders → Enable notifications** on each device over HTTPS. Allow the browser prompt. **Test alert** checks local delivery. If blocked, change site permissions and check system notification settings.

### Background delivery with the tab closed

1. Run `npm install` and `npx web-push generate-vapid-keys` locally once. Keep the key pair stable. Generate a scheduler secret with `openssl rand -hex 32`.
2. Set the following on Vercel and redeploy the project including the API routes.

| Variable | Value |
| --- | --- |
| VAPID_PUBLIC_KEY | Public key from the command, also used at build time |
| VAPID_PRIVATE_KEY | Matching private key |
| VAPID_SUBJECT | Contact URI such as `mailto:you@example.com` |
| FIREBASE_ADMIN_CREDENTIALS | Service account JSON for the same Firebase project with Firestore access |
| CRON_SECRET | Random scheduler secret |

3. Set up a scheduler to POST to `https://YOUR-DOMAIN/api/reminders` every minute with the header `Authorization: Bearer YOUR_CRON_SECRET`. The included Cloudflare Worker is one option. From the repository root run the following commands. Supply the deployed HTTPS site origin without a path for APP_ORIGIN and the same secret as Vercel for CRON_SECRET.

```sh
cd scheduler
npx wrangler login
npx wrangler secret put APP_ORIGIN
npx wrangler secret put CRON_SECRET
npx wrangler deploy
```

4. Click **Enable notifications** again on each device. Registration sends a test push. Reopen Settings after the first scheduler run and check for **Scheduler active**. Set a task reminder a few minutes ahead, close the tab and verify that the notification opens Tasks. Delivery depends on browser support, connectivity and OS settings. Signing out removes this browser’s subscription.

The scheduler reads active device records and queries the due window once per subscribed account each minute. It records a heartbeat in pushStatus and stores per-device receipts in pushReceipts. These server-only collections and pushDevices use the existing default-deny Firestore rules. Receipts include an expiresAt timestamp for optional cleanup. Monitor Firestore and hosting usage before scaling beyond personal use.

## Verify locally

Run `npm test` and `npm run build`. Tests use simulated cloud and notification services. Use a deployed HTTPS site for live push and Groq checks.
