<div align="center">

<img src="docs/images/statesync-hero.svg" alt="StateSync — switch devices, keep your place" width="100%">

# Your work has a place to come back to.

A cross-device dashboard editor that remembers **where you were**, not just what you saved.

[**Try the live demo**](https://statesync-dp47.onrender.com) · [See the walkthrough](#-try-the-cross-device-demo) · [Run locally](#-run-locally) · [Full guide](docs/guide.md)

![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-8de0ed?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=111b2d)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-8de0ed?style=flat-square&logo=javascript&logoColor=white&labelColor=111b2d)
![Storage](https://img.shields.io/badge/Storage-SQLite%20%7C%20PostgreSQL-8de0ed?style=flat-square&labelColor=111b2d)
![Challenge](https://img.shields.io/badge/SNH-Web%20Development-8de0ed?style=flat-square&labelColor=111b2d)

</div>

## The idea

Closing a tab, switching devices or losing connectivity shouldn't mean reconstructing your train of thought. StateSync captures the working context around a dashboard: the workflow step, selected widget, open settings, unfinished edits and more. Return on the same device or hand the workspace to another one and continue from a checkpoint.

The dashboard is a **sample application** built to demonstrate state recovery. Its charts use sample data; it is not a live sales analytics integration.

<img src="docs/images/how-it-works.svg" alt="Capture work, sync state, resolve conflicts, and resume on another device" width="100%">

## ✦ What you can do

| | Capability | What it demonstrates |
|---|---|---|
| ◌ | **Capture the working state** | Restore the workflow stage, selected widget, settings, drafts, temporary calculation, widget order and view context. |
| ↗ | **Continue on another device** | Use an account or a one-use invite and QR code to open the same workspace elsewhere. |
| ◇ | **Keep working offline** | Edits stay on the current device and wait to sync when connectivity returns. |
| ⇄ | **Resolve competing changes** | Compare conflicting edits and choose what to keep when devices reconnect. |
| ◷ | **Go back in time** | Preview and restore checkpoints, recover local copies, or export a backup. |
| ◉ | **Work together** | See connected participants; workspace hosts can set participant limits and remove users. |
| ◎ | **Choose how to enter** | Continue as a guest, sign in with Google, or use an email-verified password account when configured. |

## ↗ Try the cross-device demo

1. Open the [live app](https://statesync-dp47.onrender.com) on a laptop and enter a workspace. Select a widget and start changing its name **without applying the edit**.
2. Wait for the app to indicate the change is available on other devices. Choose **Open on another device**, create an invite, and scan its QR code on your phone.
3. Join on the phone and resume the workspace. Look for the same selected widget, workflow context and unfinished draft.
4. To explore offline recovery, use **Demo tools → Simulate offline**, make an edit, then reconnect. For a conflict, edit the same field on both devices before syncing and review the choices.

> **First visit?** The free Render instance may take a little time to wake up. A guest session on a different device does not automatically join your workspace: use the invite or sign into the account that owns it.

## ◇ What gets restored?

<table>
<tr><td><strong>Workspace</strong><br>Dashboard title, widget order and applied settings</td><td><strong>In-progress work</strong><br>Unfinished widget settings and temporary calculations</td></tr>
<tr><td><strong>Where you were</strong><br>Workflow stage, selected widget, settings panel and position</td><td><strong>Recovery context</strong><br>Checkpoints, pending changes and conflict choices</td></tr>
</table>

Each editor keeps its own view. Use **Resume from** to adopt another device's last synced view. Offline reload requires the app to have been opened and cached online first. The [full guide](docs/guide.md) covers offline QR handoff, backups and recovery in detail.

## ⚙ How it works

```text
  Laptop / browser A                             Phone / browser B
  ┌──────────────────┐                          ┌──────────────────┐
  │ Editor + drafts  │                          │ Resume + editor  │
  │ Local checkpoint │                          │ Local checkpoint │
  └────────┬─────────┘                          └────────┬─────────┘
           │        sync, reconnect, resolve              │
           └───────────────┬─────────────────────────────┘
                           ▼
                ┌──────────────────────┐
                │ Node.js application  │
                │ Accounts + workspace │
                │ SQLite / PostgreSQL  │
                └──────────────────────┘
```

The browser captures editor state locally and synchronizes changes with the server when available. The server stores workspaces and account data; SQLite supports local use and PostgreSQL supports deployment. A service worker caches the application for offline use after its first online visit. When concurrent changes overlap, the user is asked to resolve them.

## ◇ Run locally

**Requirements:** Node.js 22.13 or newer, below 25, and npm.

```bash
git clone https://github.com/ishaanboi/statesync.git
cd statesync
npm ci
npm start
```

Open [http://localhost:3000](http://localhost:3000) and continue as a guest. To run the automated tests:

```bash
npm test
```

For a phone demo, open the app through the same reachable HTTPS address on both devices. Google sign-in and verified email registration require additional configuration; guest mode works without those services. See the [setup and deployment guide](docs/guide.md).

## ◈ Accounts & configuration

| Setting | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Enable Google sign-in. |
| `STATESYNC_PUBLIC_ORIGIN` | Set the public origin used for OAuth redirects. |
| `RESEND_API_KEY`, `STATESYNC_MAIL_FROM` | Enable verification emails with Resend and a verified sender. |
| `STATESYNC_DEMO_OTP_EMAIL` | Restrict verification to the Resend account owner when using the test sender. |
| `DATABASE_URL` | Use PostgreSQL instead of local storage. |
| `STATESYNC_SESSION_SECRET`, `STATESYNC_SECURE_COOKIE` | Configure session signing and secure cookies for deployment. |

Never commit real credentials. The Resend test sender is limited to its account owner's email; use a verified sending domain for general registration. Google and password identities currently have separate workspace libraries, even if their email addresses match.

## Explore further

- [Full setup, recovery and deployment guide](docs/guide.md)
- [Original plan and requirements](STATESYNC_PLAN.md)
- [Live StateSync demo](https://statesync-dp47.onrender.com)

<div align="center">
<br>
<strong>StateSync</strong><br>
<sub>Pick up right where you left off.</sub>
</div>
