# StateSync Web

StateSync is a dashboard editor for the SNH-WD-01 hackathon challenge. It resumes the editor from a checkpoint that includes widget order, selection, workflow step, a temporary revenue adjustment, and unfinished widget names. See the [project plan](STATESYNC_PLAN.md) for requirements and scope.

## Run locally

1. Start the server with `node server.js` from this directory. Use Node.js 22.13 or newer. Run `npm ci` once before starting the server.
2. Open [localhost:3000](http://localhost:3000/) and choose **Try StateSync**. Each run creates a private dashboard with an unfinished Orders draft, a reporting period and a temporary revenue adjustment. The StateSync wordmark opens the recent-workspace list on this browser.
3. Choose **Open on another device → Create one-use invite**. Open the link in a second browser profile or private window and choose **Join this workspace**. The invite lasts five minutes and grants editor access. Only the device that created the demo can invite another device.
4. Run `node --test` to check workspace isolation, pairing, persistence, checkpoint encoding and conflict handling.

For a physical phone, open the same reachable HTTPS address on the laptop before creating the invite. The phone can then scan the QR with its camera. HTTPS enables offline page caching outside localhost. Set `STATESYNC_DEMO_KEY` to a private value and `STATESYNC_SECURE_COOKIE=1` behind an HTTPS reverse proxy. For the original shared dashboard, choose **Open a workspace with a key**. Its local development key defaults to `resume-demo`.

Use one Node server process and persist the directory selected by `STATESYNC_DATA_DIR` (default `.statesync`). It holds the original checkpoint, private workspace files and the cookie-signing secret. Device access lasts seven days. Pairing invites expire after five minutes and are consumed once.

## Repeat the browser checks

With Playwright and its Chromium browser installed in your test environment, run `node scripts/check-demo.mjs`. To use an existing Chrome installation, set `STATESYNC_CHROME_PATH` to its executable. The check starts a temporary server, creates separate desktop and phone browser sessions, disconnects both, transfers an offline checkpoint and resolves competing edits. It also reloads two offline tabs independently. Test data is stored in a temporary directory.

## Demo walkthrough

1. Change the dashboard title and widget order on Device A. Select a widget and change its display name and reporting period without applying them. Wait for **Available on other devices**.
2. Highlight part of the unfinished name, then wait for **Available on other devices**. Pair Device B using the invite. Its resume card shows the source device, draft text and period. Select **Resume editing** to recover the workflow, open settings and highlighted characters. The **Data** step also lets you leave a temporary revenue adjustment.
3. On Device A, open **Demo tools → Simulate offline**, change the dashboard title, and look for the pending field count. This control pauses API sync. For offline reload, first open the editor online so the browser can cache its files, then disable the device's connection.
4. On Device B, select **Sync now** to see the last server checkpoint. Change the title there and wait for **Available on other devices**. On Device A select **Demo tools → Go back online** to compare the two competing titles. Pick one and save. Device B can pick it up on its next sync.
5. Open **Activity** to show the handoff, offline save, and conflict resolution.

Shared edits merge across devices. Each active editor keeps its own step, selection, settings panel and position. Desktop restores its scroll offset. Phones center the selected widget and reopen settings as a bottom sheet. Use **Resume from** to adopt another device’s last synced view. Concurrent changes to the same title, draft, widget order or calculation require a choice. Tabs in the same browser retain their separate drafts across reloads.

## Demonstrate a handoff while both devices are offline

1. Pair the devices and open the editor on each while online so the service worker can cache the app. Disconnect both devices, edit the Orders draft on the laptop and wait for **Saved on this device**.
2. On the laptop choose **Open on another device → Create offline checkpoint link**. Scan that QR on the paired phone using the browser profile that opened the workspace. The link carries the current dashboard and drafts, so share it only with the intended recipient.
3. Review the differences on the phone and choose **Open in editor**. The phone can now continue the draft. Reconnect to sync. For a checkpoint too large for a readable QR, choose **Download offline edits** and import the file through **Checkpoints**.

## Recover an earlier version

1. In the editor, open **Checkpoints** and choose **Save checkpoint** for work you want to find again. Shared history also captures widget settings, offline reconnects, conflict resolutions, restores, and grouped autosaves.
2. Choose **Preview** to see the dashboard title, widget order, workflow, selected widget, and unfinished drafts. Choose **Restore checkpoint** to save the preview as a new shared revision. If someone saved a newer version while you were reviewing, StateSync asks you to review the updated history before trying again.
3. If you had unsynced edits, find them under **Recovery copies on this device**. StateSync retains the latest five distinct recovery copies. Shared history retains the latest 24 entries.
4. Choose **Download backup** to export your current editor state into a JSON file. Use **Open backup file** on either device to preview it and decide whether to load it. Share the file with people you want to give access to the dashboard and drafts.

StateSync generates QR codes locally using the bundled MIT-licensed qrcode-generator 1.4.4. The ordinary workspace URL reopens a previously paired browser. Pairing tokens and portable checkpoint contents travel in the URL fragment, which the browser removes from the address bar after opening. A checkpoint link contains a readable snapshot and can be reused. The single-use limit applies to pairing invites.


## Accounts and saved workspaces

From **Workspace**, choose **Continue as guest** or **Sign in or create account**. In a guest dashboard, **Save to account** attaches the existing workspace and its checkpoint history to the account. An invited editor retains editor permissions. On another device, sign in and select the dashboard under **My workspaces**. Signing out removes this browser's account session. Pending edits remain in the account's local cache. The editor offers a backup if the current checkpoint cannot sync.

New password accounts require a unique username, a valid email address and the six-digit email verification code. Keep the recovery code shown at registration. Existing email/password accounts can continue signing in with their email. **Reset password** consumes that code, signs out existing sessions and issues a replacement. Persist the whole data directory, including the SQLite account database, when moving the server.

### Optional deployment settings

| Environment variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth credentials for a Google Web application |
| `STATESYNC_PUBLIC_ORIGIN` | Stable public HTTPS origin, or a localhost origin for development |
| `RESEND_API_KEY`, `STATESYNC_MAIL_FROM` | Enable verification at email signup and emailed password reset codes with a verified sender |
| `STATESYNC_DEMO_OTP_EMAIL` | Restrict OTP emails to the Resend account owner when using its test sender |

Register the exact callback `<STATESYNC_PUBLIC_ORIGIN>/auth/google/callback` in Google Cloud. Restart StateSync after setting environment variables. Google accounts use the provider's stable subject identifier. Email/password and Google identities have separate workspace libraries even when their email addresses match. Without a configured mail sender, new password registrations are unavailable. Existing password accounts can still sign in and reset using the private recovery code. Google and guest access remain available.

## Test Google sign-in locally before deploying

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), select a project and configure Branding and Audience. For an external app in Testing, add the Google account you will use under Test users.
2. Under Clients, create a **Web application**. Add `http://localhost:3010/auth/google/callback` under **Authorized redirect URIs**. StateSync uses the server-side authorization code flow and requests only OpenID and email. [Google web server OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server)
3. From the project folder, copy `.env.example` to `.env.local` if needed. Enter the client ID and secret in that local file. Keep the origin and port consistent. Run `node --env-file=.env.local server.js`.
4. Open [the local sign-in page](http://localhost:3010/?workspaces&account) in the same browser. Choose **Continue with Google**, then **New workspace**. Sign out and sign in again with the same Google account to verify that the workspace appears under **My workspaces**.

## Deploy to Render when ready

The Blueprint uses a free Node web service and a free managed PostgreSQL database in Singapore. Render's free database expires after 30 days. Export needed data or upgrade before expiration. [Render free tier](https://render.com/docs/free)

1. Connect Render to this private repository and choose **New → Blueprint**.
2. Review both resources and apply. The server uses the private database connection for accounts, sessions, Google sign-in requests, pairing invites and workspace checkpoints. It checks database connectivity at `/healthz`. Existing local data stays on your machine. An editor backup can transfer an individual dashboard into a new workspace. [Render Blueprint reference](https://render.com/docs/blueprint-spec)
3. Copy the service's assigned HTTPS URL. Add that URL followed by `/auth/google/callback` to the Google client's **Authorized redirect URIs**. In Render's Environment settings, set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then deploy the changes. StateSync uses Render's assigned URL automatically. For a custom domain, set `STATESYNC_PUBLIC_ORIGIN` to that HTTPS origin and register its matching callback. Start sign-in on the same hostname. [Render environment variables](https://render.com/docs/environment-variables)
4. Open the assigned URL on a laptop, sign in with Google, create a workspace and wait for **Available on other devices**. Sign in on a phone and resume the same workspace. After a restart, verify the account and workspace are still available.
