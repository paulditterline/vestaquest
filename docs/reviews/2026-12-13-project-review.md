# VestaQuest project review — 2026-12-13

Scope: local tracked source, existing acceptance records, and the uncommitted work on `codex/session-lifecycle`. Baseline HEAD is `7f7b383` (PR #26, private-alpha recovery). No live board writes, remote PR/CI audit, new hardware acceptance, or heavyweight balance distribution rerun was performed. Existing source changes and generated owner artifacts were preserved; this pass changes documentation only.

## Verdict

The complete game is implemented: Slices 0–8 and Gates A–E are closed. Slice 9 remains active. Durable resume and Retry Board are already merged. Uncommitted lifecycle and Cloud changes are work in progress and the current checkout is not release-ready. Private release does not require more dungeon content, autoplay, Local API, or marketplace infrastructure.

## Findings

### P1 — different sessions have no exclusive board ownership

`PresentationCoordinator.dispatch` coalesces by session ID, while different sessions share the output queue. Creating a new session does not revoke an old session or cancel its pending durable sequence. Therefore starting another game, including New Game after a blocked run, is not a safe board takeover: different-session frames can interleave or an old blocked head can obstruct the new game. Ordered queue writes alone do not establish which game's choices the physical board represents.

Before private release, implement an explicit one-active-session-per-board contract with tested takeover/abandonment and old-controller rejection. Same-session second-phone stale-command handling already exists and is a different concern.

### P2 — expiry is indistinguishable from a temporary connection failure

The uncommitted service returns HTTP 410 for expired sessions. `ControllerClient.connect` catches all failures and sets OFFLINE; the HTTP client does not expose the server's expiry message to the UI. Users can repeatedly reconnect to a permanently unavailable run with no explanation. Add distinct expired/not-found recovery states and tests through the real HTTP/controller boundary.

### P2 — candidate expiry is insufficiently verified

The candidate defaults are seven idle days unfinished and one idle day complete. `getSession` renews `updatedAtMs`, including locked polling; expiration denies access but does not remove records. No dedicated server expiry tests were found. The pending-restart integration fixture creates at roughly 1,000 milliseconds after the epoch, then restarts with a real clock, so the new expiry check returns 410 instead of its expected 200. Fix clock consistency and add boundary/retention coverage without disabling expiry just to restore the old test.

### P2 — source lint/build failure and generated artifacts block quality checks

`SessionService.getSession` declares an unused `session` at line 113. ESLint reports it and the server build fails with TS6133. Untracked `.presentation-build` scripts add seven lint errors; chart/presentation outputs also trigger formatting warnings. Separate generated artifacts from source checks deliberately, preserving the files. The initial `npm run check` stopped at formatting, so its downstream stages were run separately for this review.

### Release evidence and operations remain incomplete

The supplied development/live harness binds to loopback. A fresh-owner phone access path, tested backup/restore and upgrade, retention/cleanup, soak evidence, and current simulator/Digital/physical release matrix are not complete. Quiet Hours are respected by avoiding forced writes, but the historical technical hardware record explicitly did not exercise active Quiet Hours. Competing-content interruption was observed; supported automatic schedule suppression is not implemented.

Historical Board Lab acceptance and deterministic tests must remain distinguished from physical acceptance. Automated-only paths include Library ambush, Prisoner Free injury/death, Hole Reach/cache/injury, failed guardian bypass and HP persistence after Run, and Lost Soul cross-run replacement/persistence. The Blades catastrophe warning awaits Board Lab review. Final balance is also unresolved, despite Gates A–E being closed.

## Initial verification (before step 1 fixes)

| Check | Result | Scope or limitation |
| --- | --- | --- |
| `npm run check` | Failed at formatting | Generated chart/presentation artifacts included in scan; later stages did not run through this command |
| `npm run lint` | Failed: 8 errors | 1 source unused variable; 7 generated presentation-script errors |
| `npm run typecheck` | Failed | Server TS6133 unused variable; other workspace checks passed, root stage did not run |
| `npm run test` | 387 passed, 1 failed | Pending durable restart test returns HTTP 410; 35 test files total |
| `npm run build` | Failed | Server TS6133 unused variable |
| `npm run test:e2e` | 5 passed | Simulator browser coverage; not lifecycle/hardware release acceptance |

The current verification result does not invalidate the recorded merged Slice 8 acceptance, but it prevents claiming the uncommitted lifecycle work is complete.

## Documentation reconciliation

- Updated `AGENTS.md`, `README.md`, and `PLAN.md` to show Slices 0–8 closed, recovery already merged, and lifecycle changes uncommitted.
- Replaced the plan's obsolete merge-recovery next step with ordered implementation and acceptance milestones and explicit exit criteria.
- Updated transport durability/restart semantics, recovery limitations, current-game hardware acceptance, and the superseded Wave/Fast recommendation.
- Preserved dated hardware and simulation evidence and labeled its scope. The earlier readiness probe excludes the exit; the later complete-run probe includes it.
- Retained the private SQLite ADR; did not invent marketplace answers or change owner-confirmed game rules.

The completion sequence and release exit criteria are canonical in `../../PLAN.md` section 14: lifecycle/checks, private operations/acceptance, content-beta balance/polish, optional watch mode, then conditional marketplace discovery/delivery.

## Follow-up review and step 1 — 2026-12-13

The findings remain actionable. The original roadmap grouped several independent changes into its first milestone; `PLAN.md` section 14 now sequences them as baseline/expiry coverage, board ownership, controller lifecycle UX, operations/acceptance, and balance/polish before optional distribution features. Board ownership is the next release-critical step; passing checks alone do not resolve it.

Step 1 is complete locally:

- Removed the unused local in `SessionService.getSession` while preserving the active-session check.
- Added an optional session clock to the development composition. The pending-sequence restart test now creates and resumes against one deterministic timeline instead of mixing epoch-based test time and wall time. Production still defaults to `Date.now()`.
- Added 10 expiry tests covering locked/ready/blocked/completed boundaries, successful-read renewal, denial without record deletion, renewal persistence across SQLite reopen, and HTTP 410 on reads/commands/retries without state/outbox mutation or presentation dispatch.
- Scoped generated chart snapshots, presentation builds, and output artifacts out of formatting/lint checks; retained all artifacts and all source checks.

Verification after these changes: `npm run check` passes, including formatting, lint, workspace/root types, all 398 tests in 36 files, and the production build. `npm run test:e2e` passes all 5 simulator browser tests. No live hardware writes were made. These changes are uncommitted; expiry defaults and read-renewal semantics remain provisional, with no retention cleanup or UX/ownership fix implied.

The initial verification table above is retained as historical evidence. Its failures are resolved by this step; board ownership, expiry UX, policy decisions, and release acceptance remain open.

## Step 2 — durable board ownership and safe takeover

Implemented locally on 2026-12-13; not committed or hardware-accepted. The initial P1 finding above describes the pre-fix implementation and is resolved for the supported single-process private deployment.

- Session creation atomically updates a singleton owner in memory/SQLite. Reads, activity renewal, command transactions (including receipt replay), and display acknowledgements reject a replaced session. HTTP returns 410 `session-superseded`; diagnostic repository reads remain available.
- SQLite migration 3 adds ownership and chooses the latest created existing session on upgrade, with insertion order breaking tied creation timestamps. Ownership survives restart. Older state, receipts, and pending intents are retained for diagnosis, not resumed.
- The coordinator serializes drains and retries across sessions. It lets an already-started old delivery settle, then skips the old remainder before starting new frames. It clears a superseded blocked head without retrying it and keeps the existing queue/cadence deadline. New input remains locked until the new stable frame arrives.
- Tests cover both repositories, old HTTP requests and duplicate commands, concurrent creation, ownership migration/restart, restart with old pending output, takeover during in-flight delivery, multiple queued creations, blocked-head removal, and a 15-second cadence across takeover.

Final verification: `npm run check` passes with 409 tests in 37 files and the production build; all 5 simulator browser tests pass. No live board writes occurred. The supported topology is one private database, one board, one server process, and one output worker; no distributed transport lock is claimed.

Next: distinct expired/missing/replaced-session controller messages and recovery, plus session-link/second-phone integration coverage. Operations, retention, soak/hardware acceptance, and provisional policy decisions remain open.

## Steps 3–4 follow-up — controller recovery and private operations

Implemented locally, uncommitted, on 2026-12-13:

- Permanent HTTP session errors now map to GAME EXPIRED, GAME NOT FOUND, and GAME REPLACED; stale choices are removed, polling stops, and the controller offers appropriate local recovery copy. Transient errors keep Reconnect. Only known status/code pairs are trusted; arbitrary server copy is not displayed.
- Real HTTP/controller integration tests cover joining a linked session on two phones and simultaneous choices advancing once. Browser tests cover the recovery screens and explicit New Game. New Game clears an obsolete link request only after confirmation; storage-denied sessions retain the newly confirmed ID in the URL. Old delayed responses cannot replace a newer session or stall its polling.
- A connected controller exposes a private **Link to this game**. Trusted-LAN setup and the same-origin proxy procedure are documented; controller HTML, creation, and linked resume were exercised through a real Vite proxy on isolated loopback ports. Actual phone/Wi-Fi/firewall reachability remains owner-dependent.
- **Show Current Board** explicitly appends one durable stable-view intent, locks input, and redraws after a competing message is resolved. It does not repeat a command, intro, or dice roll. Requests share any already-pending sequence; SQLite restart coverage verifies recovery as one frame.
- Worker queues now reject overflow above 128 outstanding frames and retain at most the recent 1,024 settled IDs by default. Essential pending frames are preserved. Duplicate-ID protection in memory has a documented finite window; SQLite receipts/intents remain authoritative.
- `npm run database -- backup SOURCE NEW_DESTINATION` creates a consistent private SQLite snapshot using the pinned runtime's backup API. It verifies structure/foreign keys, applies mode 0600, and atomically refuses destination overwrite. `verify SOURCE` is read-only and does not create or migrate missing sources. Tests restore state, ownership, and pending output from the backup. CLI backup/verify were exercised in a temporary database.
- The runtime minimum now matches the existing Node 22.23.1 pin, including backup API support. The owner guide covers setup, LAN access, credential custody, backup/restore, upgrade/rollback, candidate expiry/retention, and troubleshooting. No automatic deletion policy was silently introduced.

Final software verification: `npm run check` passes (428 tests in 39 files, formatting/lint/types/build). Nine browser tests pass. Documentation formatting and diff whitespace checks pass. The full hardware acceptance matrix is in `private-alpha-release-acceptance.md`.

The 300-run offline temporary-SQLite soak completed 5,125 accepted commands and 15,827 write attempts, recovered 100 injected failures and 138 pending-sequence restarts, and retained at most its configured 32 settled frames. It recorded zero cadence violations and zero command-limit stalls over 2.9309 virtual days. It is a reliability policy (181 victories / 119 deaths), not a new class-balance probe, approved watch mode, or wall-clock/hardware soak.

Owner-dependent gate: current Digital/physical acceptance, real phone reachability, deliberate active Quiet Hours and competing-content observations, plus expiry/history-retention decisions. The owner was asked about a hardware test window and the candidate expiry defaults; no response is assumed. No live board writes, schedule changes, external messages, or marketplace implementation were performed. Private alpha remains open, so autoplay is still gated; owner balance/content decisions and Gate F remain later work.

## Owner response — 2026-12-13

The owner requested a hardware checklist for later, so no live testing is started.
The sequenced checklist and observation template are prepared in
`private-alpha-release-acceptance.md`. The owner requested changing the expiry
policy; the replacement durations and read-renewal behavior were requested as
clarification. The existing candidate defaults remain unapproved, and no
replacement is inferred or implemented without that answer.

## Approved replacement expiry — 2026-12-13

The owner clarified and approved: completed games expire six calendar months
after completion; unfinished games expire one week after the last accepted
player choice; viewing does not extend either deadline. Implemented locally
with UTC calendar-month calculation and month-end clamping. Diagnostic record
deletion is separate and unchanged.

SQLite schema 4 persists `lastChoiceAtMs` and `completedAtMs` separately from
display/diagnostic updates. Accepted terminal commands record completion time
atomically with game state and outbox; reads, polling, rejected/duplicate
commands, retries, redraws, and acknowledgements do not renew it. Migration
reconstructs legacy activity from accepted receipt times, falling back to
creation when there are no accepted choices. The now-unused read-touch path
was removed.

Tests cover exact boundaries, accepted-choice renewal, non-renewing reads and
display activity, terminal command timestamp recording, SQLite reopen and
receipt-based migration, and six-month dates including leap-year February.
Full verification passes with 434 tests and 9 browser tests. A 30-run follow-up
soak on schema 4 completed 490 commands and 1,550 attempts, recovered 9 failures
and 13 pending-sequence restarts, and recorded zero cadence violations/stalls.
The earlier 300-run result is preserved as evidence before this expiry change.

Hardware remains deliberately deferred at the owner's request. The sequenced
checklist and blank observation template are ready in
`private-alpha-release-acceptance.md`; no live writes were performed. Changes
remain uncommitted and private-alpha physical acceptance is not declared done.
