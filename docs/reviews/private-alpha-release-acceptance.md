# Private-alpha release acceptance

Updated 2026-12-13. Slice 9 remains open until the owner-dependent rows pass. Software evidence below applies to the current unmerged feature-branch checkout, not a released version. Preserve the dated observations in earlier reviews rather than treating them as fresh acceptance.

## Software evidence

| Check | Result | Scope |
| --- | --- | --- |
| Full format/lint/types/tests/build | Passing; 434 tests in 39 files | Local deterministic verification |
| Browser acceptance | 9 passing | Simulator, permanent-session recovery, New Game links, explicit stable-board refresh |
| Session lifecycle | Passing | Expiry boundaries, calendar-month completion expiry, accepted-choice activity without read renewal, SQLite migration/reopen, distinct missing/expired/replaced states, concurrent same-session phone choices |
| Board takeover | Passing | Durable owner, old controls rejected, old in-flight prefix settles before new frames, blocked-head removal, restart/migration, cadence retained |
| Stable-board redraw | Passing | One new stable intent, no command/roll replay, input lock, deduplicated requests, restart durability |
| Backup/restore | Passing | Consistent SQLite snapshot, integrity/foreign keys, mode 0600, no overwrite/missing-source creation, pending state and owner restored; CLI smoke check |
| Local phone-controller path | Proxy verified on isolated loopback ports | Actual LAN/firewall/phone still requires owner |
| Queue storage | Bounded in memory | Defaults: 128 outstanding, 1,024 settled IDs; recent-ID idempotency only; durable outbox/receipts remain authoritative |

## Offline soak — 2026-12-13

Command: `npm run soak:private -- 300`. Uses temporary SQLite and a memory-only transport with a virtual 16-second minimum write interval. The bounded legal-command policy alternates classes, follows the shortest exit route, uses Smash/ordinary attacks, bypasses the exit when available, and leaves optional events. It is a reliability probe, not the approved watch-mode implementation or the class-readiness policy.

| Metric | Recorded result |
| --- | ---: |
| Completed runs | 300 |
| Victories / deaths | 181 / 119 |
| Accepted commands | 5,125 |
| Write attempts | 15,827 |
| Injected failures recovered | 100 |
| Restarts with pending presentation | 138 |
| Maximum settled-history retention | 32 frames (test configuration) |
| Virtual duration | 2.9309 days |
| Cadence violations / command-limit stalls | 0 / 0 |

This 300-run evidence predates the subsequent schema-4 expiry-policy change. A follow-up `npm run soak:private -- 30` on schema 4 completed 490 commands and 1,550 attempts, recovering 9 injected failures and 13 pending-sequence restarts with no cadence violations or stalls (0.2870 virtual days; 14 wins / 16 deaths).

The probe checks outbox drainage on each stable state, resumes after failures/restarts, and checks bounded queue history. It does not establish multi-day wall-clock uptime, a hardware noise budget, Quiet Hours behavior, channel arbitration, phone reachability, balance targets, or human win rates. No board token is read and no network transport is constructed.

## Owner-dependent acceptance window

Owner decision (2026-12-13): prepare the checklist for a later session; do not begin live testing now. The owner approved the replacement expiry policy: unfinished games expire one week after the last accepted choice; completed games expire six calendar months after completion. Reads do not extend either deadline. It is implemented locally, including durable schema-4 timestamps and month-end clamping.

Use `../operations/private-owner-setup.md` and `../hardware/private-playable-acceptance.md`. Confirm the actual target, saved-run handling, and competing-content window before live writes. Keep credentials and private session links out of this record.

| Target/scenario | Status | Needed evidence |
| --- | --- | --- |
| Current simulator controller flow | Software checks pass | Owner review of new status controls if desired |
| Digital Flagship current release matrix | Not run in this pass | Exact frame sequence, ordering, takeover, stable redraw and recovery |
| Physical Flagship current release matrix | Awaiting owner test window | Across-room legibility, colors, sound, normal transition and pacing |
| Phone on owner's LAN | Awaiting owner/network test | Shared link joins rather than replacing the run; two-phone stale choices remain safe |
| Active Quiet Hours | Awaiting deliberate observation | Delivery blocks without force, choices remain locked, later explicit retry resumes safely |
| Competing scheduled/manual content | Awaiting deliberate observation | Interruption is reported; supported owner pause/restore procedure recorded; no write war |
| Restart during roll / blocked retry | Automated only for new hardening | Pending frame resumes once; no reroll or invisible choice accepted |
| Takeover during old output / blocked run | Automated only for new hardening | Old output cannot follow new title; new input waits for stable frame |
| Stable frame overwritten externally | Automated redraw path passes | Show Current Board restores current state after conflict resolved; no command replay |
| Extended real-clock pilot | Not performed | Cadence, mechanical pacing, database growth, disconnects, restart and operator recovery over a deliberate longer session |

Record date, target/shell, scenario/seed/class, expected/observed behavior, and owner verdict for each live row. Existing Cloud/no-forced-write tests do not substitute for active Quiet Hours or external-content acceptance.

## Decisions still open

- Expiry policy is resolved and implemented locally as specified above. Access expiry and diagnostic record deletion remain separate; no automatic deletion is introduced.
- Diagnostic archive/deletion is separate future work. Current behavior retains state, receipts, old outbox, and Lost Soul memory; no silent cleanup is implemented.
- Approve difficulty/class disparity and the remaining content-beta scope after private-alpha acceptance. Recorded simulation policies do not set human win-rate targets.
- Gate F requires Vestaboard answers/approval before marketplace installation/auth/hosting implementation. No external contact has been sent on the owner's behalf.

Autoplay remains gated behind private-alpha completion. Marketplace implementation remains gated behind confirmed distribution requirements. Neither feature is required to close human-playable private alpha.

## Checklist to run later

Run in order during a deliberate owner-observed window. Stop on the first
unexpected write, unlocked unseen choice, retry loop, or unreadable state.
Resolve that finding before sending more physical frames. The existing game
transition preference must remain unchanged throughout.

### Before the session

- [ ] Record date, target (Digital or physical), shell, code revision, class/seed if available, and observer.
- [ ] Confirm which saved run may be abandoned. Back up its database with the documented backup tool and verify the snapshot.
- [ ] Run the local checks and read the owner setup guide. Use one server/worker and a dedicated test database for this target.
- [ ] Confirm the controller phone and computer are on the intended trusted network; copy **Link to this game** to the second phone.
- [ ] Inspect scheduled/manual board activity. If supported owner controls permit a pause, record the original settings and restore them afterward. Do not assume automatic channel suppression exists.
- [ ] Confirm the live target and explicit write gates without recording credentials. Keep the ordinary transition and at least the configured 16-second cadence.

### Pass 1 — ordinary play and two phones

- [ ] Start the game once. Observe title then class selection; no legal input appears before its corresponding stable board frame.
- [ ] Join using the shared link on the second phone. Confirm it joins the same run rather than showing a fresh title.
- [ ] Submit a choice on both phones close together. Confirm the run advances once and both phones eventually match the authoritative state.
- [ ] Reach a hero reveal, map, enemy introduction, and opposed roll. Check period trails, raw/modified totals, HP, choices, sound, timing, and across-room legibility.
- [ ] Check the Blades warning in Board Lab if selected. Do not force an unrelated route or alter the closed event roster just to reach it.

### Pass 2 — disconnect, restart, and stable redraw

- [ ] Disconnect/reconnect one phone. Confirm the saved run resumes without repeating a choice.
- [ ] Restart the server while an accepted choice has pending output. Reconnect once. Confirm pending frames resume in order without rerolling, and choices stay locked until the stable frame.
- [ ] After a stable frame, deliberately display one owner-controlled non-game message. Resolve the interruption, then press **Show Current Board** once.
- [ ] Confirm only the current stable view returns; no intro, command, or dice replay occurs and input remains locked during delivery.

### Pass 3 — takeover

- [ ] During old pending output, deliberately select New Game from an available recovery/test control. Any already-started old write may settle; the old sequence must stop before the new title begins.
- [ ] Try the old phone/link. Expect GAME REPLACED, no actionable old choices, and no old output following the new title.
- [ ] Repeat with an old blocked run if the conflict/Quiet Hours pass produces one. New Game must not retry the old blocked head or bypass cadence.

### Pass 4 — Quiet Hours and competing content

- [ ] Record any owner-setting change needed to enter an active Quiet Hours window. Submit a permitted test action once; do not request forced output.
- [ ] Confirm the delivery is blocked/reported and the controller does not unlock an unseen result. Do not repeatedly retry during Quiet Hours.
- [ ] Restore the original Quiet Hours settings (or wait for their normal end), resolve any other conflict, and press Retry Board once. Confirm no reroll and ordered resume.
- [ ] Observe a scheduled/manual-content interruption during a deliberate test, if supported. Record the actual API/controller behavior; do not infer privileged pause capability from the observation.
- [ ] Confirm VestaQuest stops/reports blocked output and never enters a write war. Restore every schedule setting changed for the test.

### Finish and record

- [ ] Complete a win or death through ordinary legal play. Check the terminal art/epitaph and sufficient display duration.
- [ ] Record any missing branch checks separately: Library ambush, Prisoner Free injury/death, Hole Reach/cache/injury, failed guardian bypass/HP after Run, and Lost Soul cross-run replacement. Automated coverage is not physical signoff.
- [ ] Stop both services; leave the final board frame without an unnecessary restoration write. Verify the transition preference and all owner schedule/Quiet Hours settings are restored.
- [ ] Record observed failures, deferred scenarios, and explicit owner verdict for each acceptance-matrix row. Do not mark the extended real-clock pilot or unvisited branches complete by implication.

Observation record (copy for each scenario):

| Field | Entry |
| --- | --- |
| Date / target / shell | Pending |
| Code revision / class / seed | Pending |
| Scenario and expected behavior | Pending |
| Actual behavior and legibility/pacing notes | Pending |
| Settings changed and restored | Pending |
| Owner verdict / follow-up | Pending |
