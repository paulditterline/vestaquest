# Private playable Cloud acceptance

Reviewed 2026-12-13. The checklist below targets the complete current game. The August records are historical Slice 3 evidence; they do not close Slice 9 release acceptance.

This runbook exercises the same authoritative session, renderer, presentation
coordinator, and output queue used by the local Playable Board Lab, but sends
the resulting stable frames to an explicitly selected Cloud board.

## Safety contract

- `npm run dev` is always memory-only, even when `.env` contains live tokens.
- Live mode listens only on `127.0.0.1`; the token remains in the server process
  and is never returned by an HTTP route or bundled into the web app.
- Physical mode requires `--live`, `--target physical`, the physical token, and
  both exact acknowledgement values from `.env.example`.
- The queue enforces at least 15 seconds between Cloud writes. The recommended
  development setting is 16 seconds.
- The Cloud API enforces the owner's Quiet Hours. This harness never sends
  `forced: true`.
- The playable vertical slice does not change the board's transition preference,
  so there is no transition setting to restore after a run.
- Stopping the server leaves the last game frame on the board. It does not spend
  another physical write restoring the message that preceded the test.

## Configure

Keep the write-scoped development credential and acknowledgements in the ignored
root `.env` file. Never put a token into `.env.example`, a shell command, a URL,
the browser, a screenshot, or a commit.

For the owner's black-shell Flagship, verify these variable names are present:

```text
VESTAQUEST_SPIKE_PHYSICAL_CLOUD_TOKEN
VESTAQUEST_ENABLE_LIVE_WRITES
VESTAQUEST_ENABLE_PHYSICAL_WRITES
VESTAQUEST_MINIMUM_WRITE_INTERVAL_MS
```

The transition-spike and private-playable harness intentionally share this
development credential and the same explicit write acknowledgements.

## Run

Stop any existing local VestaQuest development server, then run:

```sh
npm run dev:physical -- --shell black
```

Open <http://127.0.0.1:5173/?mode=play&shell=black>. Starting a new game sends
the title and class-select layouts as two deliberate board writes, so the first
choice remains locked for roughly two Cloud cadence intervals. Each accepted
choice then remains locked until its new board state is delivered.

Use `npm run dev:digital -- --shell black` for a configured Digital Flagship.
Digital mode still requires the general live-write acknowledgement, but never
the physical-board acknowledgement.

## Acceptance checklist

Record the date, target, and observations without recording the token.

- The startup log says `physical Cloud board (black shell)` and never prints a
  credential.
- Title and class-select arrive in order.
- The controller offers no choice until the corresponding board frame arrives.
- Choosing Warrior, Rogue, or Wizard advances exactly once.
- Play a complete current dungeon through combat, class action, an event,
  progression/equipment, and the guarded exit; record class/seed and outcome.
- Hero, enemy, dice, and victory/death frames arrive in order and remain legible.
- The controller remains only the numbered input surface.
- The board's Quiet Hours are respected.
- The board's transition preference is unchanged after the run.
- Refreshing the browser resumes the current session without replaying a choice.
- The terminal board frame remains readable from normal room distance.

Repeat with the simulator, Digital Flagship, and physical Flagship and record
separate dated results. Exercise disconnect, restart during a reveal, blocked
retry after restart, duplicate/stale input, two controllers on one session, and
new-game takeover (implemented locally; physical acceptance remains open). Deliberately verify
Quiet Hours blocking/recovery; merely avoiding forced writes does not prove it.
Record black/white shell legibility and room-scale timing gaps honestly.

The harness is loopback-only. It does not yet provide a documented fresh-owner
phone/LAN setup; that is a Slice 9 release requirement.

## Competing-content test window

Before live writes, inspect the owner's schedule and current display. Arrange an
owner-controlled quiet test window. If supported controls allow temporary
schedule changes, record the original state and restore it after the test;
this project has no implemented automatic channel-pause integration. If a
message interrupts delivery, stop, resolve the conflict, and use Retry Board.
Do not repeatedly retry against an active schedule. Record interruption and
restoration observations without credentials. The supported pause mechanism
and deliberate conflict/Quiet Hours evidence remain open release work.

## Recorded technical run — 2026-08-10

- Target: owner's black-shell physical Flagship through the Cloud API.
- Path: title → class select → Rogue → placeholder room → provisional victory.
- Controller behavior: input remained locked until each stable Cloud frame was
  accepted, then exposed only the legal numbered choices.
- Delivery behavior: every command advanced once; title, class selection, room,
  and terminal outcome arrived in order under the configured 16-second cadence.
- Cloud readback after completion exactly matched the expected terminal layout:
  `YOU ESCAPED`, `CLASS: ROGUE`, `TEST ROLL: 4`, `VERTICAL SLICE ONLY`, and
  `PROVISIONAL OUTCOME`.
- Transition preference observed after the run: Classic/Fast. The playable path
  made no transition-setting calls.
- No forced write was sent. Quiet Hours were not active during this run, so their
  blocking behavior was not deliberately exercised.
- Credentials were absent from HTTP responses and startup/output logs.
- Still requires owner observation: room-distance readability, sound, perceived
  pacing, and whether the complete controller-to-board path feels acceptable.

## Recorded owner acceptance — 2026-08-10

- The owner observed the full sequence in the room and controlled it through the
  numbered web controller.
- Observed path: title → class select → Wizard → placeholder room → provisional
  death (`YOU DIED BY THE DARKNESS`, test roll 3).
- The controller exposed the three class numbers only after class selection was
  stable, then exposed the room's single legal option and reached `COMPLETE`
  after the terminal frame.
- Owner verdict: “it all looks great.” The complete path's room-scale display,
  physical behavior, pacing, and controller handoff are accepted for Slice 3.
- Live output was stopped immediately after confirmation; the terminal frame was
  left on the board without an unnecessary restoration write.
