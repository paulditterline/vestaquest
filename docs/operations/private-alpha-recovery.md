# Private-alpha save and display recovery

Reviewed 2026-12-13. Durable recovery is merged; lifecycle additions below are uncommitted. The follow-up verification passes, with lifecycle UX and board ownership implemented locally and pending merge. Use `private-owner-setup.md` for setup, phone access, backup/restore, upgrade, and troubleshooting. Live release acceptance remains open.

VestaQuest treats the server's SQLite database as authoritative. The browser
stores only the active session ID; it never stores game state, dice state,
board credentials, or pending commands.

## Normal resume

- Refreshing or reopening the controller requests the saved session from the
  server.
- The response contains only the current controller status and legal numbered
  inputs.
- If a process restart interrupted a board sequence, reconnecting restarts its
  first pending durable presentation intent in sequence order.
- Input stays locked until the stable frame is confirmed as displayed.
- Repeated reconnects and a second controller viewing the same session coalesce
  onto the same dispatch; they do not duplicate a choice or board sequence.

The feature-branch lifecycle work adds `?mode=controller&session=<session-id>` (or `mode=play`) routing. A valid explicit link takes precedence over browser storage; an invalid explicit link blocks startup. After successful resume and storage, the session parameter is removed from the URL. Treat session IDs/links as private access material. The connected controller exposes **Link to this game** for joining from a second phone; the LAN procedure is documented in `private-owner-setup.md`. Actual phone reachability still needs owner acceptance.

If browser storage is unavailable, the controller retains the confirmed session in the URL for resume. Only successful connections update the stored/linked ID. Starting New Game clears or replaces an obsolete URL request so it cannot silently override the new run on reload.

## Interrupted board output

A delivery that exhausts its safe retries changes the display status to
`BLOCKED`. VestaQuest stops sending later frames and does not accept another
game choice. This prevents the controller from advancing beyond an uncertain
physical board.

The controller then offers **Retry Board** and **New Game**:

- **Retry Board** resumes from the first pending durable frame. It does not
  reroll dice, repeat a game command, or skip a transient presentation.
- **New Game** abandons the blocked run from the controller's perspective and
  starts a separate session. The old session remains in SQLite for diagnosis.
  New Game atomically transfers this private board's ownership. The old run's
  reads, commands, and retries return HTTP 410 `session-superseded`. Its pending
  outbox remains stored for diagnosis but cannot resume. The controller still
  presents this response as GAME REPLACED and offers New Game; use the new owner's link to join instead.

After a server restart, no in-memory queue record is assumed to be valid. The
same Retry Board operation reconstructs the pending sequence from SQLite.

## Operator checks

1. Keep `.vestaquest/sessions.sqlite` private and include it in normal local
   backups while a run matters.
2. If the controller shows `LOCKED` after a restart, leave it open; reconnect
   automatically resumes pending output.
3. If it shows `BLOCKED`, resolve connectivity or competing-board activity,
   then press **Retry Board** once.
4. If retry blocks again, do not repeatedly force writes. Inspect the server
   log and board connectivity before another attempt.
5. Use **New Game** only when abandoning the interrupted run is acceptable.

Automated coverage verifies stable resume, pending-sequence resume, blocked
retry in the same process, blocked retry after process restart, controller
locking, and exact ordered delivery.

## Approved expiry behavior and remaining work

The owner approved the replacement policy on 2026-12-13: unfinished games expire one week after the last accepted player choice (creation if none); completed games expire six calendar months after the terminal choice. Reads, polling, rejected/duplicate commands, board retries/redraws, and display acknowledgements do not renew either deadline. Six calendar months are calculated in UTC with month-end clamping. The implementation is local and pending merge. Expiry returns HTTP 410 with GAME EXPIRED and no stale choices; missing/replaced sessions have specific recovery, while temporary failures retain Reconnect. Expiry does not delete the diagnostic record.

The follow-up fixed the restart fixture with an injected consistent clock. Expiry boundaries, non-renewing reads, accepted-choice activity, calendar-month clamping, schema migration, SQLite reopen, and HTTP 410 without dispatch are covered; the current full suite passes 434 tests including takeover, controller lifecycle, backup, and stable-frame redraw coverage.

Backup/restore tooling, upgrade/rollback instructions, a documented trusted-LAN phone path, and an offline soak are now available. Before private release, complete the owner-dependent hardware matrix in `../reviews/private-alpha-release-acceptance.md`. See `PLAN.md` section 14 and the dated project review.

## Board ownership and takeover (local, pending merge)

One private database represents one board, served by one VestaQuest process and
one output worker. Starting a game replaces the database's active session in
the same transaction that creates its initial outbox. Two phones may control
that same session; creating another session replaces it for both phones.

New Game waits for an already-started old queue delivery to settle before
sending the new title. It skips the rest of the old sequence and discards an
old blocked queue head without retrying it. The same queue retains its cadence
deadline; the new controller stays locked until its own stable frame arrives.
An in-flight old write may still finish after New Game is requested. No old
frames follow the new game's first frame through this worker.

SQLite schema migration 3 persists the active session. On upgrade from older
schemas it selects the most recently created session, breaking creation-time
ties by insertion order; older sessions become inactive. Back up the database
before upgrading. No session rows or old outbox records are deleted by takeover.
Starting multiple server processes against the same physical board is not a
supported deployment; database ownership is not a distributed transport lock.

## Restore a stable saved frame

When a completed or actionable game is still saved but another message replaced
its board frame, resolve the competing display activity and press **Show Current
Board**. This writes one durable stable view, locks input until delivery, and
never replays a game command, intro, or dice roll. Duplicate refresh requests
share the pending sequence. It also survives process restart. This is an
explicit operator/player action, not automatic overwriting of external content.

Schema migration 4 persists separate last-choice/completion timestamps. Legacy
read/display update timestamps do not prolong expiry: accepted receipts supply
the activity time, with creation used if there is no accepted choice. The
terminal phase determines the completed deadline even while its display is
locked or being redrawn.
