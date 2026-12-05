# StateSync Web — Product Requirements and Plan of Action

> **Purpose:** Working project brief for the SNH'26 Web Development challenge, SNH-WD-01, “StateSync Web: Websites That Resume Themselves.”
>
> **Source challenge:** [SpectoV National Hackathon — Web Development track](https://snh.hiringspectov.com/tracks/web-dev/)
>
> The dashboard editor and recovery workflows are implemented. The table below maps the challenge to the running app. The phased plan records the original design. See the [walkthrough](README.md) for the current controls.

## What judges can verify

| Challenge requirement | Action | Evidence in the app |
|---|---|---|
| State capture | Edit an Orders name, select several characters and leave settings unapplied | The resume card shows the draft and period. Resume restores the highlighted text. |
| State synchronization | Change the dashboard title on one paired device | The other device receives the title while retaining its own workflow position. |
| Conflict resolution | Edit the same field independently, then reconnect | Compare both values against the shared starting value, choose one and observe both devices converge. |
| Cross-device recovery | Create a private demo, then pair a phone with a one-use invite | The phone opens the saved stage, selected widget and pending settings. |
| Offline and online transitions | Disconnect, edit and reload after the app has cached its files | The draft survives locally. Reconnect to publish it or carry it to a paired device in an offline checkpoint QR. |
| Restoration of unfinished workflows | Leave a temporary adjustment and an unapplied widget draft | The second device can continue the calculation or apply the pending settings. |

## 1. Executive summary

Build a web application that lets a user edit a dashboard and resume the same work on another device after closing the tab or losing connectivity. StateSync must restore more than saved records: it should recover the editor's layout, selected widget, open panel, workflow stage, unsaved changes, and recent actions. Changes should be saved locally while offline, synchronized when connectivity returns, and presented clearly if two devices edited the same content.

The demo should make the recovery visible: edit on Device A, go offline, make additional edits, then open Device B and recover the work. Show the saved checkpoint, pending offline edits, and any conflict resolution in the interface.

## 2. Problem and goal

### Problem

Web applications commonly lose a user's working context when they change devices, lose connectivity, close a browser, switch tabs, encounter a crash, or return later. A conventional autosave may preserve document data but not the user's position in a workflow or the exact editing context.

### Goal

Demonstrate a functional cross-device web app that captures, synchronizes, and reconstructs a user's operational state, including unfinished work.

### Success criteria

- A user can make edits while online and resume them from a second browser/device.
- A user can continue making edits while offline; the UI indicates that they are local and pending sync.
- Reconnection synchronizes pending changes and surfaces concurrent edits without silently discarding either side.
- Recovery restores the document content and useful working context (selection, panel, workflow stage, navigation/scroll position).
- The demo visibly explains what was restored and what needs user attention.

## 3. Scope

### In scope for the MVP

- A single-user dashboard builder/editor with sample dashboards and widgets.
- Account or demo identity sufficient to associate state across devices/browsers.
- Automatic local state capture and recovery after refresh or tab closure.
- Cross-device synchronization through a backend.
- Offline editing and a visible pending-sync queue.
- Conflict detection and a user-understandable resolution flow.
- Restore of unfinished workflow and editor context.
- A guided demo/reset path for judging.

### Out of scope unless time remains

- Production-grade real-time multi-user collaboration.
- Arbitrary third-party website integrations or a browser extension.
- Full permission administration, enterprise policy controls, and audit compliance.
- Guaranteed restoration of browser-managed state that the app cannot access.
- Complex arbitrary merge of every possible data type.

## 4. Users and primary scenarios

### Primary user

A person working in a web app who needs to resume unfinished work after an interruption or device change.

### Scenario A — Switch devices

1. User opens a dashboard on Laptop A.
2. User adds or moves widgets, edits a title, selects a widget, and opens its settings.
3. StateSync saves the working state.
4. User opens the same account/dashboard on Tablet B.
5. StateSync restores the content and editor context and indicates when it was last synced.

### Scenario B — Work offline and recover

1. User opens the dashboard while online.
2. Connectivity is lost.
3. User makes edits and sees “Saved on this device — waiting to sync.”
4. User opens another device or returns online.
5. StateSync synchronizes the queued edits and reports the result.

### Scenario C — Resolve simultaneous edits

1. The same dashboard is opened on two devices.
2. Each device edits the same field or layout from a shared starting point.
3. On synchronization, StateSync detects the divergent versions.
4. StateSync preserves both versions and asks the user to choose or combine the conflicting changes.

## 5. Functional requirements

### FR-1: State capture

Capture and persist the minimum useful working state:

- **Document data:** dashboard title, widget list, widget configuration, and layout/order.
- **UI position:** selected widget, active tab or side panel, open/closed panels, and scroll position where practical.
- **Workflow stage:** current step (for example, choosing data, arranging widgets, or reviewing changes).
- **Unsaved work:** field drafts and edits not yet confirmed by the user.
- **Navigation state:** current dashboard and editor route.
- **Sync metadata:** local revision, server revision, last successful sync time, and pending operations.

Do not store secrets or authentication tokens in the recoverable state payload. Treat permissions as server-authoritative; restore the view only after the server confirms the current user's access.

### FR-2: Automatic recovery

- On app start, detect a recoverable local session and offer or automatically restore it.
- Restore the correct dashboard and editor stage.
- Restore selection, panels, drafts, and scroll position when the target device can represent them.
- If part of the state cannot be restored, explain what was restored and what was unavailable.
- Provide a clear “Start fresh” or “Discard this recovery” action.

### FR-3: Local persistence

- Save state changes locally as the user works, with debouncing for frequent input.
- Recover from refresh, tab closure, or browser restart on the same device.
- Store versioned state so older saved snapshots can be migrated or safely rejected.
- Provide a visible save indicator: saving, saved locally, syncing, synced, or error.

### FR-4: Cross-device synchronization

- Associate saved work with a stable user and workspace/dashboard identifier.
- Upload changes when online and download the latest server state when opening on another device.
- Track revision/version and last synced timestamp.
- Retry transient failures and retain local pending changes until acknowledged.
- Avoid repeated duplicate operations when a retry occurs.

### FR-5: Offline/online transition

- Detect connectivity changes and update sync status.
- Allow supported editing to continue offline.
- Queue offline operations locally in order.
- Synchronize queued work after reconnecting.
- Surface failed operations and provide retry or recovery options without losing local data.

### FR-6: Conflict handling

- Detect when a local edit is based on an older server revision.
- Preserve both local and remote versions before resolution.
- Automatically merge independent changes where the merge is safe (for example, edits to different widgets).
- Ask the user to resolve overlapping edits (for example, two different values for the same dashboard title).
- Show the differing values and provide explicit actions such as “Keep mine,” “Use latest,” or “Review both.”
- Record the resolution as a new revision and confirm successful synchronization.

### FR-7: Permissions and access safety

- Validate authorization on the server for every fetch and write.
- Never trust a permission value restored from local state.
- If access has changed, do not expose protected content; show a clear access message and preserve only safe local draft data if policy allows.

### FR-8: User feedback and control

- Show sync status and last successful sync time.
- Explain when the user is editing an offline copy.
- Show a recovery summary after restoring a session.
- Let the user discard a stale recovery or choose among available versions.
- Provide a demo reset action that returns to a known baseline.

## 6. Non-functional requirements

- **Reliability:** Local edits remain available through refresh and temporary network loss.
- **Consistency:** Acknowledged server revisions have a clear ordering; stale writes cannot silently overwrite newer state.
- **Performance:** Capture should not block typing or dragging; frequent updates should be batched/debounced.
- **Security:** Authenticate users, authorize server-side, validate payloads, and avoid storing credentials in snapshots.
- **Privacy:** Persist only state needed for recovery; communicate what is saved and support clearing local recovery data.
- **Accessibility:** Status changes and conflict prompts are perceivable by screen readers, keyboard operable, and not color-only.
- **Compatibility:** Core flows work in current desktop and mobile browsers; device-specific UI state degrades gracefully.
- **Observability for demo:** Show revision, sync status, queued operation count, and conflict outcome in a simple debug/status panel.

## 7. Proposed application behavior and screens

### Main editor

- Dashboard canvas with draggable/reorderable sample widgets.
- Editable dashboard title and widget settings.
- A workflow indicator (for example: Data → Layout → Review).
- A selection/settings panel whose open state is recoverable.
- A persistent sync badge: **Synced**, **Saving**, **Offline**, **Pending sync**, or **Conflict**.

### Recovery view

On opening a recoverable session, show a concise summary such as: “Recovered Sales Dashboard — Layout step, 3 local edits, last synced 2 minutes ago.” Offer **Resume** and **Start fresh**.

### Conflict view

Show the conflicting field or widget, both values, and an explicit resolution choice. Keep the rest of the app usable where safe.

### Demo controls

- Simulate offline/online state for repeatable judging.
- Open a second device/browser session using the same demo account.
- Reset the demo workspace to its baseline state.
- Optional status panel showing device ID, local/server revisions, queued edits, and latest sync event.

## 8. Proposed technical design

This is a starter architecture recommendation, not a challenge-mandated stack. Use the team's existing stack if one has already been selected.

### Client

- Web app with a typed state model and explicit persistence/sync layer.
- IndexedDB for durable local snapshots and queued operations; localStorage only for small preferences or a recovery pointer.
- A service worker may support app-shell caching, but the MVP must still explain offline editing separately from offline page loading.
- Connectivity events plus actual request success/failure determine sync state; the browser's online flag alone is not proof of server reachability.

### Server

- Authenticated API for loading a dashboard, saving a new revision, and retrieving revision metadata.
- Database stores user/workspace association, current version, and snapshots or operations.
- Conditional writes using a base revision/ETag (or equivalent) detect stale updates.
- Server validates identity, permissions, payload schema, and revision before accepting changes.

### State model (illustrative)

```json
{
  "schemaVersion": 1,
  "workspaceId": "demo-workspace",
  "documentId": "sales-dashboard",
  "document": {
    "title": "Sales overview",
    "widgets": [],
    "layout": []
  },
  "ui": {
    "workflowStep": "layout",
    "selectedWidgetId": "revenue-chart",
    "activePanel": "widget-settings",
    "scrollY": 240
  },
  "drafts": {},
  "localRevision": 12,
  "baseServerRevision": 9,
  "updatedAt": "2026-11-30T00:00:00.000Z"
}
```

Store only serializable, app-owned state. Exclude transient runtime objects, access tokens, and server-authoritative permissions.

### Sync lifecycle

1. User action updates in-memory app state.
2. Client writes a versioned snapshot/operation to local durable storage.
3. UI reports local save immediately.
4. If online, client sends pending work with its base server revision and an idempotency key.
5. Server validates authorization and revision; it accepts or reports a conflict.
6. Client records acknowledgement/new server revision and removes acknowledged queue entries.
7. On conflict, client preserves both versions, merges safe independent changes, and requests user choice for overlaps.

## 9. Acceptance criteria for the hackathon demo

- [ ] Editing a dashboard title and widget layout survives a page refresh.
- [ ] The selected widget, active settings panel, and workflow step are restored after reopening.
- [ ] Opening the same demo account on a second browser/device retrieves the latest synchronized state.
- [ ] Going offline still allows the agreed MVP edits and marks them as pending sync.
- [ ] Reconnecting sends the queued edits and confirms the server revision.
- [ ] Two sessions editing the same field create a visible conflict; neither value disappears before resolution.
- [ ] Resolving the conflict produces a synchronized final state on both sessions.
- [ ] The UI shows last sync status/time and the number of pending edits.
- [ ] Demo reset restores a known starting state.
- [ ] Access checks are enforced by the backend; the client cannot grant itself permissions by changing stored state.

## 10. Plan of action

### Phase 1 — Confirm decisions and define the demo

- Agree on the user story and dashboard-builder scope.
- Choose the team's framework, backend, and persistence services.
- Decide demo identity/login approach and target browsers/devices.
- Sketch the editor, recovery summary, sync states, and conflict screen.
- Define the state schema and list which actions are supported offline.

**Deliverable:** short product/design decisions and demo script.

### Phase 2 — Build the vertical slice

- Create the editor with a small set of editable widgets.
- Implement a typed, serializable working-state model.
- Persist locally and restore after reload.
- Add visible status indicators and a recovery summary.

**Deliverable:** same-device recovery works reliably.

### Phase 3 — Add server-backed cross-device state

- Add identity/workspace association and authenticated load/save APIs.
- Add server revisions and conditional writes.
- Sync local state to the server and load it in a second session.
- Show last synced time and revision/status.

**Deliverable:** online cross-device resume works.

### Phase 4 — Add offline queue and reconnect sync

- Persist pending edits/operations in IndexedDB.
- Add offline indicator and retry behavior.
- Replay queued operations after reconnect with idempotency protection.
- Verify queued changes survive reload while offline.

**Deliverable:** offline-to-online flow works without losing edits.

### Phase 5 — Add conflict detection and resolution

- Reject or flag stale-base writes on the server.
- Merge independent fields/operations when safe.
- Build the conflict comparison and explicit resolution UI.
- Confirm the resolved revision propagates to both sessions.

**Deliverable:** simultaneous edits are recoverable and understandable.

### Phase 6 — Polish, validate, and rehearse

- Add permission checks, schema validation, and useful failure messages.
- Check keyboard operation and status announcements.
- Add reset/demo controls and seeded sample data.
- Walk through the acceptance criteria and rehearse the judging flow.
- Prepare a fallback recorded or scripted path in case venue connectivity is poor.

**Deliverable:** stable, repeatable hackathon demo and concise explanation of the architecture.

## 11. Suggested demo script (3–4 minutes)

1. Open the seeded dashboard on Device A and point out the current workflow step and sync status.
2. Change the title, move a widget, select it, and leave its settings open.
3. Show that edits are saved and identify the current revision.
4. Simulate network loss; make another edit and show the pending-sync state.
5. Open Device B with the same demo identity and show the latest server-synced work and restored context.
6. Reconnect Device A and show pending changes sync.
7. Create an overlapping edit on both devices, show conflict detection, resolve it, and verify the final value on both.
8. Close with how local persistence, revision checks, permissions, and recovery fit together.

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Browser storage is cleared or unavailable | Explain limits; sync promptly when online; handle storage errors visibly. |
| Offline operations replay twice | Use idempotency keys and server acknowledgements. |
| Stale state overwrites newer state | Require base revision/conditional writes and retain both versions on conflict. |
| Device-specific UI state does not fit another screen | Restore semantic context (selected item, step, panel) and clamp/omit pixel positions when needed. |
| Browser says online but API is unreachable | Use request outcomes and retries as the source of sync truth. |
| Demo accounts/devices are confusing | Provide a clear seeded identity, device labels, and reset control. |
| Feature scope grows beyond hackathon time | Finish local recovery → online cross-device sync → offline queue → conflict handling in that order. |

## 13. Implementation decisions

- Browser JavaScript, IndexedDB and a service worker support local recovery. A tab-local snapshot preserves separate working positions during concurrent editing.
- A single Node process persists revisioned checkpoints on disk. Edits use conditional writes, operation receipts and field-level merging.
- Each demo workspace uses owner and editor permissions. Pairing is explicit and single-use. The original shared workspace still accepts its configured key.
- A second browser profile can stand in for the phone. Physical devices need a reachable HTTPS origin for the full offline walkthrough.
- Text, reporting periods, widget order, calculations and workflow navigation work offline. Creating or joining a workspace requires a connection. A previously paired device can accept a portable checkpoint while disconnected.

## 14. Source-derived requirements versus proposals

The challenge explicitly calls for **state capture, state synchronization, conflict resolution, cross-device recovery, offline/online transition, and restoration of unfinished workflows**. It describes state such as UI position, unsaved work, workflow stage, selected components, temporary calculations, navigation state, permissions, and partially completed actions.

The dashboard editor, screen designs, technical stack suggestions, detailed acceptance criteria, and phased schedule in this document are proposed implementation choices intended to demonstrate those requirements within a hackathon MVP.
