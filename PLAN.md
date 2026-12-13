# VestaQuest implementation plan

Status: Slices 0–8 and Gates A–E complete and merged; Slice 9 active

Last updated: 2026-12-13

Target hardware: Vestaboard Flagship, 6 rows by 22 columns

## 1. Purpose

VestaQuest is a short, solo dungeon-crawling RPG performed on a physical Vestaboard. The board is the shared theatrical display for everyone in the room; a phone is a deliberately small controller that submits the numbered choice currently shown on the board.

The first product goal is a complete private version that the owner can run without Vestaboard+. The later product goal is a curated Vestaboard+ Marketplace release, subject to Vestaboard confirming its current third-party installation, authentication, input, and game-session APIs.

This plan turns the confirmed design in `AGENTS.md` into small, testable delivery slices. It does not freeze unresolved balance values or marketplace assumptions.

## 2. Product north star

A successful run should feel like a strange mechanical object in the room is running a dungeon for the people gathered around it:

- The board makes every important reveal: maps, choices, enemies, dice, damage, treasure, level-ups, escape, and death.
- The controller normally shows only the legal numbered inputs and connection/session status.
- Every board update earns the noise, delay, and physical wear it causes.
- Runs are short enough to finish in one sitting, targeting roughly ten meaningful locations on the successful path.
- The objective is always to find and escape through the exit, but classes, discoveries, equipment, and decisions create different routes through that objective.
- Failure erases the run's power. A later Lost Soul may remember only the failed hero's class and cause of death; it returns no old equipment.

## 3. Release definitions

### Private playable alpha

One owner can start and finish a deterministic VestaQuest run through a local mobile web controller, with either a simulated board or the owner's Flagship as output. It includes all three classes, exploration, automatic advancement, basic equipment, at least one class-biased event per class, combat, an exit challenge, victory, and the six-row death epitaph. Credentials remain server-side, and Vestaboard+ is not required.

### Private content beta

The private alpha is expanded into a replayable, balanced short game with the initial enemy and event roster, authored or hybrid map variety, class actions, Wizard scroll affinities, robust recovery, accessibility checks, and deliberate physical-board pacing.

### Marketplace candidate

The content beta is adapted to Vestaboard's confirmed current marketplace contract. This is a separate release track, not an assumption built into the private version. No work will target the deprecated Subscription API unless Vestaboard explicitly directs us to it.

### Post-MVP experiment

Autoplay/watch mode uses the same game engine and legal-command interface as human play. It is not required for the first complete human-playable run.

## 4. Confirmed design baseline

The detailed canonical requirements live in `AGENTS.md`. The implementation plan assumes these central choices are settled unless the owner revises them:

- Title: **VestaQuest**, with `A VESTABOARD RPG` on the title screen.
- Solo character: Warrior, Rogue, or Wizard.
- Shared stats: HP, Power, Defense, Skill, and Luck.
- Compact slots: weapon, armor, consumable; Wizard also has a small scroll pouch.
- Navigation moves between meaningful rooms, not corridor animation frames.
- Available cardinal directions are visible; the nature of an unexplored room is not.
- Core resolution uses visible opposed D6 rolls.
- Combat menu: Attack, class action, Item, Run.
- Warrior: once-per-enemy Smash, roll 2D6 and keep the higher die.
- Rogue: once-per-enemy Steal, with an Unaware bonus before the enemy's first action.
- Wizard: single-use Fireball, Lightning, and Stun scrolls with readable enemy affinities.
- HP is shown physically as healthy white tiles and lost red tiles, with a textual or positional redundancy where needed.
- Automatic level-ups; no point-allocation screen.
- Dark, terse, mostly straight dungeon fiction.
- Death ends the run and displays cause, class, rooms found, enemies slain, and graph distance to the exit.

## 5. Decision gates

Decision gates prevent an unconfirmed preference from becoming an expensive architectural commitment. A gate may be resolved in a short design conversation, an Architecture Decision Record, or a measured prototype.

### Gate A — implementation stack, resolved 2026-08-09

Selected engineering stack:

- Node.js 22 LTS and strict TypeScript throughout.
- npm workspaces with `apps/server`, `apps/web`, and small shared packages.
- React plus Vite for the controller and local board simulator.
- Fastify for the long-running session server and per-board output worker.
- Vitest for unit/integration tests and Playwright for browser flows.
- SQLite behind a persistence interface for private mode; defer hosted-database selection until the marketplace contract is known.
- Zod or an equivalent runtime-schema library at API and persistence boundaries.

Why this shape: a long-running server suits authoritative sessions, credential custody, queues, and LAN/cloud adapters better than a serverless-first framework. TypeScript allows the domain, renderer, server, and web client to share command/view contracts without sharing secret-bearing transport code. The workspace boundaries remain deployable without turning the early project into many independently versioned services.

The stack is an engineering decision based on the platform constraints; the owner is not expected to choose framework plumbing. Slice 1 pins Node 22.23.1 for development/CI and TypeScript 6.0.x for compatibility with the current typed linting toolchain. Fastify and SQLite will be added only when the authoritative session slice needs them.

### Gate B — signature physical transition, resolved 2026-08-09; superseded 2026-08-11

Current decision: preserve the owner's ordinary transition for every frame and do not change the device preference during opposed-roll sequences. Final Slice 5 physical review on 2026-08-11 superseded the earlier Wave/Fast experiment below. Staged per-die reveals and Local API column behavior remain optional later work.

Earlier physical findings retained for context:

- Classic/Gentle kept unchanged cells still but introduced the roll tiles, result numbers, and verdict effectively together.
- Wave/Gentle produced the intended left-to-right spatial order but felt too slow.
- Wave/Fast preserved that order at an acceptable pace and was accepted by the owner for the current design.
- Wave intentionally moves more flaps than Classic. The documented Cloud API does not offer a changed-cells-only, left-to-right hybrid.
- Local API `column` remains worth testing later for per-message control, but it is not an MVP blocker and must not be assumed to preserve unchanged cells until physically verified.

The physical Flagship was tested successfully through the Cloud API with Quiet Hours respected and the prior transition preference restored. Separate Digital Flagship validation remains useful for integration checks but is no longer a blocker for the transition-design decision.

Original experiment definition:

Prototype the two-state initiative reveal on:

1. the local deterministic simulator;
2. Vestaboard's official Digital Flagship;
3. the physical Flagship through the Cloud API;
4. the Local API if enabled.

Measure whether a single final write can keep scaffold cells still while revealing the white roll track, result, and right-positioned winner from left to right. Record video or written observations for Classic, Wave, and the relevant Local API column transition.

Fallback order if the ideal effect is unavailable:

1. Preserve the two-state opposed-roll composition and accept extra movement from Wave.
2. Use Classic so only changed cells move, accepting a less ordered reveal.
3. Redesign spatial placement so the natural transition order creates the intended suspense.

Do not implement per-tile network writes; the Cloud cadence makes that both slow and wasteful.

### Gate C — map grammar, resolved 2026-08-10

Prototype at least three exact 6x22 exploration layouts and choose:

- grid dimensions and placement;
- whether a logical map cell is one flap or a visually stronger two-flap cell;
- HUD placement for HP/stats and available directions;
- current, explored, frontier, encounter, and dead-end symbols/colors;
- a non-color-only redundancy for all important states;
- ten authored maps versus a validated hybrid generator.

Decision:

- Use a 5x5 logical grid on the right, with each room represented by two physical flaps. Center `MAP` above its ten columns.
- Keep the class, level, HP text/bar, Power, Defense, Skill, Luck, and rooms-found count in the left 11 columns. Show directions compactly on the final row as `1N 2E 3S 4W`.
- Use blank pairs for unexplored space, yellow `?` for an available unknown frontier, shell-contrasting `.` for explored rooms, green `@` for the current room, red `!` for an active threat, orange `!` for a resolved fight, and red `X` for a discovered dead end. Symbols make every critical state readable without color alone.
- Numbered direction choices are authoritative. Visual adjacency does not imply that two rooms connect.
- Trying a dead end reveals its red `X`, removes that direction, and leaves the character in the current room. It costs the choice but causes no damage by itself.
- Ordinary discovered connections are traversable both ways. Resolved encounters do not retrigger. A green current-room marker takes display priority; after the player leaves, any resolved orange encounter marker underneath it becomes visible again.
- Build ten authored topology templates with randomized content and a hidden exit. Each template has one entrance and multiple valid, suitably distant exit candidates; exactly one actual exit is selected secretly per run and is never shown before discovery.

Quality follow-up, 2026-08-12:

- Every authored topology must contain at least two ordinary-path junction rooms and at least one loop; a single corridor with cosmetic dead ends is not sufficient.
- Hidden exits remain seven to ten shortest-path moves from the entrance, with a catalog-wide average of at least 8.5. A few tighter ring maps provide variety while deeper candidates carry most runs toward the ten-location target.
- Branches and loops are explicit graph connections. Visual adjacency on the 5x5 display still never creates an implied passage.

These decisions were reviewed in the exact 6x22 Board Lab on a black-shell presentation. The renderer also requires shell-aware contrast and snapshot coverage for a white-shell Flagship.

### Gate D — first balance model, before the complete combat slice

Confirmed on 2026-08-11: ordinary attacks oppose `D6 + POWER` against
`D6 + DEFENSE`; a tie blocks; a win deals 1 HP; a margin of 3+ deals 2 HP;
and damage is capped at 2 HP. Target roughly two successful player hits and
two to three rounds for an ordinary enemy. Warrior Smash remains a once-per-
enemy `2D6` keep-high attack. Maximum HP is five. Level 1 values are Warrior
`HP5 P5 D4 S2 L2`, Rogue `HP4 P3 D3 S5 L5`, and Wizard `HP3 P5 D2 S3 L4`.
The hero automatically reaches Level 2 at four unique rooms and Level 3 at
seven, restoring 1 HP per level. Warrior grows Power then Defense; Rogue grows
maximum/current HP then Skill; Wizard grows maximum/current HP then Power.
Run is an opposed `D6 + SKILL` contest. Success retreats to the room from which
the hero entered while preserving the enemy's HP and active-threat marker;
failure consumes the hero's turn before the normal enemy action.
Initiative is rolled once per combat as opposed `D6 + SKILL`, with raw dice and
modified totals shown; ties go to the player. An enemy that wins acts before the
first menu, and re-entering an undefeated threat rerolls initiative.
The first approved enemies are Ghoul (`HP2 P3 D2 S3`, with a 2-damage hit
restoring 1 HP) and Skeleton Knight (`HP3 P4 D4 S2`, relying on armor rather
than an additional special rule). Late-dungeon elites are Fire Demon
(`HP3 P5 D3 S4`; Fireball heals, weak to Lightning) and Ice Demon
(`HP3 P4 D4 S2`; weak to Fireball, resists Lightning). Stun affects both
normally. The approved Lost Soul remembers the most recent failed hero's class
and cause of death, appears off the critical route, and returns no old gear.
The Wizard has a three-slot scroll pouch starting with Fireball, Lightning, and
Stun. Every class starts with a one-slot Healing Draught restoring 2 HP. It may
be used as a turn in combat or as a context-sensitive map choice with no enemy
action; the map HUD identifies the held item. Standard found weapons and armor
grant `+1 POWER` and `+1 DEFENSE`, with no initial `+2` gear. Unaware grants
Rogue Steal `+1`; Run has no modifier beyond the opposed Skill totals.

Decide initial values in data/configuration rather than hard-coded branches:

Gate D is resolved. Treat these numbers as data-driven playtest hypotheses, not
permanent balance guarantees.

The first values are hypotheses. Automated seed runs and physical play sessions should tune them without changing engine code.

### Gate E — content semantics, before content beta

Resolved by the owner on 2026-09-14:

- Lost Soul remembers the prior failed hero's class and cause of death, appears off the selected critical route, and never returns old equipment.
- Room of Blades retains its raw 1 versus 6 instant death and warns `ONE MISSTEP CAN KILL` before the choice.
- Successful clues are always truthful; any later unreliable clue must identify its doubt on the board.
- Every run has a deterministic Fire or Ice Demon hybrid guardian with `FIGHT`, a class-specific bypass, and `RETREAT`. Failed bypass begins combat and cannot make the run unwinnable.
- Autoplay is lightly weighted and class-aware, uses ordinary cadence, respects Quiet Hours, stops after one terminal run, and has a hard command limit.

### Gate F — public distribution, before marketplace architecture

Get dated answers from Vestaboard to the questions in `AGENTS.md`. The key blocker is the supported replacement for multi-customer Subscription API installation/authentication and whether third-party interactive controllers/game sessions are accepted. Record answers and create ADRs for authentication, hosting, persistence, privacy, support, and message arbitration before marketplace code begins.

## 6. Technical architecture

The game engine must never know whether a frame goes to a browser, the owner's board token, a LAN board, or a future marketplace installation.

```mermaid
flowchart LR
    C["Minimal phone controller"] -->|"numbered command + id"| S["Authoritative session service"]
    A["Autoplay policy"] -->|"legal command"| S
    S --> G["Pure game domain"]
    G -->|"semantic game view"| R["Pure 6x22 renderer"]
    R -->|"validated frame"| Q["Per-board output queue"]
    Q --> M["In-memory simulator transport"]
    Q --> V["Cloud API transport"]
    Q --> L["Local API transport"]
    Q -. "future confirmed contract" .-> P["Marketplace transport"]
    S --> D["Persistence boundary"]
```

### Implemented workspace boundaries

Gate A is resolved. Current source boundaries:

- `packages/game`: seeded random source, state machine, rules, commands, legal choices, derived statistics, map graph, and content interfaces.
- `packages/board`: supported character codes, exact layout type, primitives, semantic screen renderers, frame validation, and readable/numeric snapshots.
- `packages/contracts`: versioned controller/session payload schemas that contain no credentials.
- `apps/server`: authoritative sessions, persistence, input idempotency, timing, output sequencing, and transport configuration.
- `apps/web`: numbered controller, local 6x22 simulator, development inspection panels, and accessibility aids.
- Package-local tests and fixtures plus `tests/e2e`: golden seeds, semantic views, layouts, transport transcripts, and browser checks.
- `packages/transport`: Cloud and memory adapters, cadence, ambiguity reconciliation, and output queue. Local and marketplace adapters remain future work.

Content can begin in `packages/game` as data modules. Extract a separate content package only if authoring and validation genuinely benefit from it.

### Domain model rules

- A run has a persisted seed. The seed plus ordered accepted commands must make outcomes reproducible.
- The server is authoritative for random rolls. The browser never supplies results.
- Each displayed choice has a stable choice ID and visible number. The controller command includes the session ID, expected view version, visible choice number, and an idempotency key; the authoritative session service maps that number to the current stable choice ID.
- Input is accepted only for the current actionable view. Duplicate commands return the existing result; stale or simultaneous commands cannot advance the state twice.
- Domain transitions emit semantic views and optional timing intent, never raw Vestaboard calls.
- Counters such as rooms found, enemies slain, and cause of death update inside the same atomic transition as the underlying event.
- `ROOMS UNTIL EXIT` is shortest traversable graph distance from the death room to the exit under the run's defined topology. The rule for unopened class-biased branches must be fixed with the map grammar and covered by examples.
- Autoplay requests one of the currently legal commands through the same interface. It receives no privileged engine mutation path.

### Renderer rules

- Every final Flagship frame is exactly 6 rows by 22 columns.
- Every cell is an official supported code; no convenient Unicode placeholders cross the renderer boundary.
- A semantic screen renderer is a pure function.
- Layout primitives handle bounded text, alignment, regions, color cells, and clipping explicitly.
- Validation fails closed before a frame reaches any transport.
- Snapshots store both a human-readable representation and the numeric character array.
- Color is never the sole carrier of a critical fact.
- Transitions are presentation instructions attached after rendering; game correctness does not depend on transition fidelity.

### Session and output rules

- A session moves through explicit phases such as title, class select, room reveal, choice, roll scaffold, roll result, consequence, combat art, player turn, enemy turn, level-up, victory, and death.
- The server locks input as soon as it accepts a choice and exposes only the next legal input after all mandatory display states have been scheduled.
- The output queue permits one in-flight write per board, coalesces obsolete nonessential frames, but never drops ordered dramatic/gameplay frames.
- Cloud delivery enforces a configurable interval of at least 15 seconds and respects Quiet Hours.
- Retries are idempotent and cannot reorder frames. A failed send does not roll again or repeat a game transition.
- The application stores enough session and queue intent to recover safely after restart. It must choose explicitly whether to resume a pending reveal or show the current stable state.
- If another app or manual message replaces VestaQuest on the board, private alpha may report the interruption; it must never start a write war. Marketplace message suppression depends on Vestaboard's contract.

### Secrets and privacy

- Cloud and Local API keys are server-side secrets only.
- `.env` is ignored; `.env.example` names variables without values.
- Logs redact tokens, board identifiers where appropriate, controller session secrets, and all request headers containing credentials.
- Private mode should not require player accounts or collect personal information.
- Analytics are opt-in and out of scope until marketplace privacy requirements are known.

## 7. Board-state design workflow

Every screen should be developed in this order:

1. Write its semantic input and why the physical update is necessary.
2. Sketch six 22-cell rows using only supported characters and named color cells.
3. Implement a pure renderer and exact-array validation.
4. Add readable and numeric snapshots for representative and worst-case content.
5. Inspect black- and white-board versions in the local simulator at room-like size.
6. Verify critical screens in the official Digital Flagship.
7. Exercise only milestone screens on the physical board, at a safe cadence.
8. Record any copy limit, transition behavior, or contrast finding back in fixtures and documentation.

Text overflow is a design failure to handle deliberately, not something to clip silently. Enemy, item, and cause names need tested board-safe display names alongside their fuller internal names.

## 8. Build → test → build loop

### Fast inner loop — no Vestaboard required

Run the server and web app against an in-memory transport. A development panel may select fixtures, seeds, and screen states, but it must remain outside the production controller experience. Changes are checked with formatter, linter, type checker, unit tests, renderer snapshots, and focused browser tests.

Goal: seconds to see a changed exact 6x22 frame and play a deterministic run locally.

### Integration loop — official Digital Flagship

Send selected layouts through the same queue and Cloud transport intended for hardware, using a write-scoped development token associated with the Digital Flagship. Validate encoding, credentials, cadence, server behavior, and broad transition behavior without making the physical board flap repeatedly.

Goal: prove the real API boundary after local tests pass.

### Physical acceptance loop — deliberate milestones

Use the owner's Flagship for experience questions the browser cannot answer: legibility across the room, sound, pacing, suspense, transition order, color contrast, and whether a sequence feels worth its mechanical movement. Begin with title, class selection, exploration HUD, initiative/roll reveal, HP damage, enemy art, choice marker, victory, and death.

Goal: validate the medium, not debug basic array dimensions on hardware.

Live hardware tests are opt-in commands, never part of the default test suite, and never force delivery through Quiet Hours.

### Content and balance loop

Run thousands of deterministic simulated games with simple legal-command policies. Check invariants and distributions rather than declaring automated play to be fun:

- every generated map is connected and has a valid exit path for every class;
- a successful path is near the intended room budget;
- no class is routinely blocked from necessary progression;
- damage, healing, treasure, levels, and exit readiness remain within target bands;
- every event and enemy is reachable in authored test seeds;
- every run terminates under bounded autoplay;
- death statistics and graph distance remain correct.

Then tune through human room playtests. Capture seed, class, result, duration, number of writes, confusing screens, and moments people enjoyed; avoid collecting player identities.

## 9. Test strategy and merge gates

### Required automated layers

1. **Domain unit/property tests**
   - Seeded randomness and replay.
   - Command legality and state transitions.
   - Opposed rolls, affinities, items, equipment, level-ups, and statistics.
   - Map connectivity, exit reachability, shortest distance, and generator bounds.
   - Invariants across large seed sets.

2. **Renderer unit/snapshot tests**
   - Exact 6x22 dimensions and supported codes.
   - Maximum-length names, values, and menus.
   - White- and black-board title variants.
   - Map/HUD states, HP bars, roll scaffold/result pairs, art, victory, and death.
   - Numeric arrays as the authoritative snapshots; readable rows for review.

3. **Server/transport integration tests**
   - Fake clock and in-memory transport.
   - 15-second Cloud cadence, ordered frames, retry/backoff, coalescing, and recovery.
   - Duplicate, stale, simultaneous, and malformed commands.
   - Token redaction and outbound payload validation.
   - Cloud/Local adapters tested against mocked HTTP contracts by default.

4. **Browser end-to-end tests**
   - Create/resume session, class select, numbered choices, controller lock/unlock, reconnect, and completed run.
   - Multiple phones choosing simultaneously.
   - Simulator fidelity and basic mobile accessibility.

5. **Manual milestone tests**
   - Official Digital Flagship checklist.
   - Physical Flagship checklist with transition and cadence notes.

### Definition of done for every feature PR

- The branch contains one coherent slice and no credentials or unrelated formatting churn.
- Acceptance criteria in the PR description are demonstrably met.
- New rules have deterministic tests; new board states have exact snapshots.
- Formatting, linting, type checking, unit/integration tests, and relevant browser tests pass locally.
- The local simulator was inspected for any visual change.
- Digital or physical board validation is included when the slice crosses that boundary; otherwise the PR explicitly says it was not required.
- Documentation, fixtures, and `AGENTS.md` are updated when a decision or verified platform behavior changes.
- Error paths, restart/reconnect behavior, and accessibility are considered in proportion to the slice.
- The PR is reviewed before merge. Prefer squash merge so each focused branch becomes one coherent mainline change.

## 10. Branch and PR workflow

- `main` is protected conceptually from direct feature work and should remain runnable/reviewable.
- Branches use the `codex/` prefix and a narrow outcome, for example `codex/simulator-foundation`.
- Start each branch from updated `main`.
- Commit in small, intentional units while building; do not combine generated files, credentials, or unrelated cleanup.
- Before opening a PR, run the complete non-hardware verification command documented by the selected stack.
- Open a draft PR once the architecture and tests are visible; mark it ready only after its checklist passes.
- Do not merge a PR with known failing required checks. Document deliberately deferred follow-ups as issues, not hidden TODOs in the handoff.
- Tags/releases begin when the private alpha is playable; suggested prerelease sequence is `v0.1.0-alpha.*`, then `v0.2.0-beta.*` as content stabilizes.

The initial documentation baseline is the repository's root commit. `main` should point to that baseline, after which implementation begins on `codex/simulator-foundation`.

## 11. Delivery roadmap

Branch names describe anticipated slices. They may be split further if a PR becomes difficult to review, but should not be combined into a single large build.

### Slice 0 — documentation baseline

Status: **Complete**

Branch: `codex/project-research`

Artifacts: `AGENTS.md`, `PLAN.md`, `README.md`

Acceptance:

- Official capabilities and public unknowns are clearly separated.
- Confirmed owner direction and unresolved decisions are recorded.
- Development, testing, branch, and PR loops are explicit.
- No stack dependencies or credentials are introduced.

After the root commit, establish `main` at this commit and create the first implementation branch.

### Slice 1 — simulator and renderer foundation

Status: **Complete**

Branch: `codex/simulator-foundation`

Gate: A

Build:

- Workspace/tooling skeleton and documented local commands.
- Official Flagship character-code table and branded layout types.
- Runtime validator for exact supported 6x22 arrays.
- Pure canvas/text/region primitives.
- Local visual simulator with black- and white-board shells.
- Initial fixtures: title, class select, HP bar, choice marker, initiative scaffold/result, and death screen.
- CI for formatting, lint, types, unit tests, snapshots, and a basic browser smoke test.

Acceptance:

- No network or physical board is required to render and inspect every fixture.
- Invalid dimensions and unsupported codes fail before transport.
- Human-readable and numeric snapshots agree.
- The simulator communicates flap cells and colors clearly enough for design review.

### Slice 2 — transport queue and transition spike

Status: **Complete**. Cloud/physical Gate B is resolved. Digital Flagship remains an optional integration check rather than a blocker.

Branch: `codex/transport-transition-spike`

Gate: B

Build:

- Transport interface and capability metadata.
- In-memory transport and fake-clock output queue.
- Cloud Read/Write adapter with server-side environment configuration.
- Cadence, one-in-flight write, retry, cancellation/coalescing, and redacted logs.
- Opt-in Digital/physical test command and checklist.
- Transition experiment for title inversion, selection marker, opposed dice, and HP loss.

Acceptance:

- Automated queue tests prove no writes closer than the configured Cloud interval.
- A failure/retry cannot reorder frames or re-run a roll.
- The Cloud API accepts validated layouts through the production adapter; the physical Flagship receives the signature sequence. Digital Flagship remains an optional integration check.
- The physical findings for the signature dice reveal are recorded and Gate B is resolved.

Local API support can enter this slice if the board is already enabled; otherwise add it after private alpha behind the same transport contract.

### Slice 3 — vertical game kernel

Status: **Complete**

Branch: `codex/game-kernel`

Current checkpoint: the deterministic kernel, versioned controller contracts, semantic 6x22 vertical-slice renderers, authoritative session service, sanitized Fastify routes, minimal numbered controller, presentation coordinator, loopback-only playable development composition, and SQLite persistence are merged. Integration and real-browser tests cover HTTP → ordered memory-board delivery → display unlock, controller recovery, deterministic replay, idempotency, concurrency, exact layouts, and process-restart resume. A separately gated live composition reuses that pipeline with the Cloud transport while keeping ordinary development memory-only. On 2026-08-10, a technical physical run delivered title → class select → Rogue room → provisional victory in order with exact Cloud readback. The owner then observed and controlled a complete title → class select → Wizard room → provisional death path in the room and accepted the display, physical behavior, pacing, and controller handoff. Slice 3 is closed.

Build:

- Seeded RNG, clock interface, run state, legal commands, semantic views, and replay log.
- Title → class select → one placeholder room → one choice → victory/death vertical path.
- Authoritative session service with idempotent versioned commands.
- Minimal numbered mobile controller and reconnect/resume behavior.
- Persistence interface with a private-mode implementation.

Acceptance:

- The same seed and command log reproduce the same run and board frames.
- Duplicate or simultaneous input advances exactly once.
- Restart/reconnect returns the current stable board state and legal choices.
- A tiny end-to-end run works in the local simulator and through the Cloud transport.

### Slice 4 — map exploration

Status: **Complete**. Merged after owner playtesting on 2026-08-10.

Branch: `codex/map-exploration`

Gate: C

Build:

- Map graph/topology format and validator.
- Chosen board map/HUD grammar with current location, frontier directions, explored rooms, encounters, and dead ends.
- Initial authored topology set and deterministic content placement, or the exact hybrid approved at Gate C.
- Movement commands between meaningful rooms.
- Room count and shortest-distance-to-exit calculation.

Acceptance:

- Every topology is valid and winnable for all three classes.
- Available directions are clear while destination types remain unknown.
- Map information is readable on black and white Flagships without relying only on color.
- Golden seeds cover branches, loops, dead ends, and alternate exit paths.

### Slice 5 — core combat and death

Status: **Complete and merged**. Gate D and final owner visual/physical review were approved on 2026-08-11.

Branch: `codex/core-combat`

Gate: D

Build:

- Initiative, attack/defense, margin damage/cap, enemy turns, Run, HP bars, and death.
- Warrior Smash as the first class action.
- Ghoul and Skeleton Knight as the first enemies.
- Record the required full-board combat introduction art beat; finalize its
  visual design with the other pixel-art interstitials in Slice 8.
- Opposed-roll scaffold/result sequencing using the transition decision from Gate B.
- Preserve the owner's ordinary transition for every frame; do not change the board preference during rolls.
- Show healing and updated HP before the automatic enemy response.
- Six-row death epitaph and exact statistics.

Acceptance:

- Combat is deterministic and all tie/damage/death cases are tested.
- The physical roll reveal remains legible and satisfying at the real cadence.
- Maximum HP remains representable without ambiguous bars.
- Death cause, counters, and rooms-until-exit are correct for golden runs.

### Slice 6 — class identity, equipment, and progression

Branch: `codex/class-readiness-simulation`

Status: **Complete and merged**. Historical implementation and acceptance evidence: The first playable feature implements the Wizard's three-scroll pouch, spell submenu, Fireball/Lightning/Stun resolution, initial Ghoul and Skeleton Knight affinities, exact board views, persistence, and controller flow. Automated verification and owner Board Lab review passed on 2026-08-12. Rogue Steal/Unaware and its first enemy-specific equipment rewards also passed owner Board Lab review on 2026-08-12. Ordinary class-specific weapon/armor rewards after victories passed owner physical review on 2026-08-23, including safe post-combat continuation and the empty-slot Iron Sword and Chain Mail Equip flows. The owner also physically approved replacing the opposed-roll solid color tracks with four period characters on 2026-08-23. A 3,000-run deterministic shortest-route probe on 2026-09-13 reached an exit-ready state in 99.8% of Warrior runs, 64.4% of Rogue runs, and 80.1% of Wizard runs, with zero command-limit stalls. Exit-ready means alive one room before the hidden exit at Level 3, all three core encounters defeated, and both equipment slots filled. The provisional 50% regression floor proves no class is routinely blocked; the large class spread remains explicit Gate E evidence, not a final win-rate target.

Closure update: **Complete and merged on 2026-09-14** after owner approval of the simulation evidence.

Build:

- Rogue Steal/Unaware timing.
- Wizard scroll pouch; Fireball, Lightning, and Stun.
- Enemy weakness/resistance/immunity/healing affinity model with explicit board feedback.
- Weapon, armor, consumable, replace/leave flow.
- Automatic levels and three class growth curves.
- Class selection stats and class-safe item tables.

Acceptance:

- Each class changes tactical play without creating a separate rules engine.
- Scroll affinity surprises are learnable and never communicated only after unexplained punishment.
- Inventory choices fit the board and never require a backpack UI.
- Simulated distributions show all classes can reach an exit-ready state.

### Slice 7 — events and dungeon information

Branch: `codex/event-distribution`

Status: **Complete and merged**. Historical implementation and acceptance evidence: The event foundation defines and validates finite authored graphs with one-to-four numbered choices, immediate or visible opposed-check branches, margin/catastrophe outcomes, explicit terminal outcomes, truth-tagged transient clues, exact 6x22 event views, controller contracts, and restart-safe presentation intents. The approved Solid Door passed owner Board Lab review on 2026-08-24, including its eligible cache, correct combined level/equipment stats, and no retrigger after backtracking. Room of Blades uses `D6 + SKILL` versus `D6 + DANGER 3`; ties fail, ordinary failure deals 1 HP, failure by 3+ deals 2 HP, raw player `1` versus Danger `6` causes instant death, and success opens the shared eligible cache. Its success, cache/equip, combined-stat, persistence, and resolved-room no-retrigger flows passed owner Board Lab review on 2026-08-26 with a Level 3 Rogue and Shadow Knife. Ancient Library uses Wizard keep-high `POWER` versus `DANGER 4`, scroll/healing/dead-words success rewards, and a persistent Skeleton Knight ambush on failure. Its Wizard success, replacement-scroll, persistence, combined-stat, and resolved-room no-retrigger flows passed owner Board Lab review on 2026-08-26; the ambush branch remains automated-test verified. Chained Prisoner uses class-neutral raw opposed rolls: Free is `2D6` keep-high versus `D6`, ties succeeding, with a 1 HP chain wound on failure; Question is `D6` versus `D6`, ties failing, with a harmless failure. Either success gives a transient truthful shortest-path direction to the hidden exit. Its Question success, truthful clue, Leave persistence, and resolved-room no-retrigger flows passed owner Board Lab review on 2026-09-13; the Free injury/death branches remain automated-test verified. Strange Hole offers Luck-based Look for truthful direction information or a harder Skill-based Reach for the shared cache; a failed Reach deals 1 HP and can kill with cause `THE DARK`. Its Look success, truthful clue, board presentation, and pacing passed owner Board Lab review on 2026-09-13; the Reach/cache/injury branches remain automated-test verified. The owner closed the private-alpha roster at these five events on 2026-09-13. Each run now selects exactly three deterministically from its topology and hidden exit, independently of class, and places as many as possible off the selected shortest route before maximizing graph spacing. Catalog tests cover every topology/exit combination, enforce three unique noncombat rooms with at least two graph moves between events, and measure a 4.67-move average minimum spacing. A complete owner Board Lab run approved the resulting event density on 2026-09-13. Call for Help, Fresh Bread, and Loved-One Apparition are deferred to content beta.

Closure update: **Complete and merged on 2026-09-14**.

Build:

- Reusable multi-step event state machine with numbered choices and visible opposed checks.
- Private-alpha roster: Library, Solid Door, Room of Blades, Chained Prisoner, and Strange Hole.
- Deterministic, class-independent three-of-five selection with off-route and graph-spacing preferences.
- Call for Help, Fresh Bread, and Loved-One Apparition deferred to content beta.
- Class-biased outcome tables that do not rewrite the dungeon around the class.
- Truth-tagged transient exit clues.
- Rewards, ambushes, injury, information, and concise failure copy.

Acceptance:

- All paths terminate or deliberately transition into combat/another choice.
- Successful clue rolls obey their truth contract.
- Off-class outcomes remain interesting while class specialties feel valuable.
- No required clue is stored on the controller or permanent HUD.

### Slice 8 — exit, roster, art, and complete runs

Branch: `codex/complete-run-content`

Gate: E

Status: **Complete and merged**. The approved hybrid Demon exit—deterministic Fire/Ice selection independent of class, direct combat, one class-specific keep-high bypass against provisional Danger 5, retreat, persistent failed-bypass combat, and terminal victory—passed owner Board Lab review on 2026-09-29. The owner-approved enemy introductions, front-facing Warrior/Rogue/Wizard introductions, gold victory arch, and Lost Soul presentation are merged. Complete-run golden seeds cover a victory and a late final-guardian death for every class, including both Demon types and the complete hero/enemy/victory art sequence. A 200-seed bypass-policy sweep per class completed with no command-limit stalls and averaged 8.9–9.8 rooms per run. The detailed closure evidence is recorded in `docs/reviews/slice-8-golden-runs.md`; preserve the class outcome spread as balance evidence rather than silently retuning it.

Build:

- Exit guardian framework and approved fight/choice variants.
- Fire/Ice Demons and finalized initial enemy behaviors.
- Lost Soul behavior approved at Gate E.
- Full initial item, scroll, event, enemy-art, victory, and copy set.
- Finalize the three required pixel-art interstitial families after reviewing
  Vestaboard examples: selected hero, pre-fight enemy, and victory exit door.
- Complete run pacing near the ten-location target.

Acceptance:

- Golden seeds demonstrate a full win and representative deaths for every class.
- Content names and copy fit worst-case board layouts.
- Enemy art is readable at room distance and does not compromise action clarity.
- Human playtest notes show a complete run is understandable without consulting the phone for game information.

### Slice 9 — private alpha hardening

Branch: `codex/private-alpha-hardening`

Status: **Active**. Durable save/resume covers stable sessions and reconnect-driven pending-presentation recovery. A blocked delivery stops the queue and locks input; Retry Board resumes the first pending durable frame without replaying the accepted game command, including after a process restart. The behavior and operator procedure are documented in `docs/operations/private-alpha-recovery.md`.

Current review (2026-12-13): recovery work is already merged in PR #26. The `codex/session-lifecycle` feature-branch work adds owner-approved expiry, session links, and Cloud compatibility fixes. The follow-up restored passing checks and added expiry coverage; it does not close Slice 9. See `docs/reviews/2026-12-13-project-review.md` and section 14 below.

Build:

- Save/resume and interrupted-board behavior.
- Session expiry, second-phone behavior, process restart, disconnect, and transport error UX.
- Quiet Hours protection and transition preference preservation/restoration if used.
- A deliberate physical-test-window procedure that detects competing scheduled content and, only where supported by reversible owner controls, pauses it and restores it afterward; VestaQuest must not start a write war.
- Setup, configuration, backup, security, troubleshooting, and hardware test documentation.
- Optional Local API adapter if not already delivered.

Acceptance:

- A fresh owner can configure private mode without Vestaboard+ and without exposing a token to the browser.
- A long soak run does not violate cadence, loop indefinitely, or reorder states.
- Recovery scenarios have explicit behavior and tests.
- Release checklist passes on simulator, Digital Flagship, and physical Flagship.

### Slice 10 — autoplay/watch mode

Branch: `codex/autoplay`

Build only after Gate E and private alpha:

- Bounded legal-command policy over the normal engine.
- Visible start/stop and cadence settings that respect Quiet Hours.
- Optional weighted behavior if pure random choices produce consistently uninteresting runs.

Acceptance:

- Every watch run stops at one victory/death or a documented hard safety bound.
- Autoplay cannot bypass input legality, queue limits, or normal statistics.
- Manual control can stop it cleanly without corrupting the session.

### Slice 11 — marketplace discovery and candidate

Branch: start with `codex/marketplace-discovery`

Gate: F

First produce written findings and ADRs. Only then implement the confirmed installation/authentication adapter, hosted persistence, privacy/support requirements, marketplace controller entry point, and multi-tenant isolation. Keep the private adapters working from the same engine and renderer.

## 12. Initial physical acceptance matrix

| Moment | What the simulator proves | What the physical board must prove |
| --- | --- | --- |
| Title inversion | Exact composition and board-color variant | Contrast, presence, acceptable flap movement |
| Class select | Stats and choices fit | Readable across the room |
| Map/HUD | State distinctions and legal directions | Color/position clarity in real lighting |
| Choice marker | Correct selected option and locked input | Confirmation feels timely, not like a wasted write |
| Opposed roll | Scaffold/result diff and ordering | Suspense, changed-cell behavior, sound, transition fidelity |
| Enemy art | 6x22 silhouette and supported codes | Recognizable at viewing distance |
| HP loss | White/red count and text redundancy | Damage reads immediately and is not color-only |
| Death epitaph | All statistics fit | Emotional timing and sufficient display duration |

## 13. Risks and mitigations

- **Cloud cadence makes normal UI assumptions unusable.** Model screens as deliberate theatrical beats, queue them explicitly, and prove pacing on hardware early.
- **Desired selective reveal may not exist in public Store transport.** Separate frame composition from transition capability and keep fallbacks acceptable.
- **The controller could become the real game screen.** Keep production controller payloads limited to legal inputs/status and review every overflow request as a board-layout problem first.
- **Procedural generation can produce invalid or bland runs.** Begin with authored topology templates, validate invariants, and randomize bounded content.
- **Short-run opposed rolls can be swingy.** Keep values data-driven, cap catastrophic margins where appropriate, simulate distributions, then playtest.
- **Color-only states exclude players and fail in poor light.** Pair color with stable position, labels, or supported characters and test both frame colors.
- **External messages may interrupt the game.** Detect/report rather than fight for the display; a scheduled riddle blocked a queued physical result frame during testing on 2026-08-23. Provide a reversible owner-controlled test-window procedure if supported, and confirm marketplace session arbitration with Vestaboard.
- **Marketplace assumptions could cause a rewrite.** Keep domain/rendering/transport boundaries strict and defer the marketplace adapter until its contract is verified.
- **Mechanical testing can become noisy and slow.** Make local simulation authoritative for correctness, use Digital Flagship for integration, and reserve physical writes for experience milestones.

## 14. Completion roadmap

Reviewed 2026-12-13. Complete means evidence recorded against the exit criteria below, not merely code present. Slices 0–8 are closed; do not reopen settled game design as part of hardening. Marketplace delivery remains conditional on Vestaboard approval.

### 1. Close session lifecycle and current verification failures (Slice 9)

Implementation sequence refined after reviewing the report:

1. **Complete locally, pending merge:** restore the verification baseline and add deterministic expiry/restart coverage. Full checks pass with 398 tests plus 5 browser tests. The initial candidate expiry was superseded by the owner-approved policy below.
2. **Complete locally, pending merge:** enforce one active game per private board/database, with atomic takeover, serialized pending-output handling, restart persistence, and rejection of old controllers. Operational support is one process/worker per board. Full checks pass with 409 tests plus 5 browser tests.
3. **Implemented locally, pending merge:** distinct expired/missing/replaced-session controller recovery, confirmed session links, same-session phone concurrency, and delayed-response guards. The owner-approved replacement expiry is implemented locally: unfinished games expire one week after the last accepted choice, completed games six calendar months after completion, and reads never renew activity. Schema 4 persists separate timestamps; Cloud response/reconciliation fixes have fixture coverage and need live integration acceptance.
4. **Software/operations work implemented locally; owner acceptance pending:** bounded queue retention, backup/restore tooling, trusted-LAN controller instructions, upgrade/rollback guide, explicit stable-frame redraw, and the 300-run offline soak. Full checks pass with 434 tests plus 9 browser tests. Finish the deferred live matrix in `docs/reviews/private-alpha-release-acceptance.md` before closing Slice 9.
5. Finish owner-reviewed balance/polish, then optional watch mode and conditional marketplace delivery (milestones 3–5 below).


- Completed locally: unused-variable error, consistent restart clocks, expiry boundary/completed/unfinished/SQLite/HTTP tests.
- Completed locally: owner-approved expiry. Use one week from last accepted player choice (creation if none) for unfinished games; six calendar months from terminal choice for completed games. UTC month-end dates clamp. Viewing/polling, rejected or duplicate choices, display retries/redraws, and acknowledgements do not renew expiry. Schema 4 persists activity/completion separately; legacy values come from accepted receipts. Expiry denies access without deleting diagnostic records; automated archival/deletion remains separate work.
- Completed locally: distinct expired/missing/replaced messages, no stale choices or futile reconnect, confirmed link handling, second-phone concurrent-choice integration tests, and guards against delayed old responses/polls.
- One active game per private board/database is implemented locally. Preserve the tested takeover contract: old controls rejected, in-flight delivery settles before new frames, old pending sequence cannot resume, and cadence survives blocked-head removal. Replaced-session controller messaging is implemented locally.
- Verify the feature-branch Cloud `success` response and ambiguous 409 reconciliation changes with fixtures and integration evidence. Do not change the owner's transition preference.
- Generated artifacts are preserved and separated from source checks. Formatting, lint, types, 434 tests, production build, and 9 browser tests pass locally. Merge/release review is still pending.

Exit: lifecycle behavior is documented and tested, all checks pass, and the reviewed implementation is merged. Initial failures and remaining limitations are recorded in the dated review.

### 2. Close private operations and release acceptance (Slice 9)

Current evidence, a sequenced test checklist, and owner-dependent rows are in `docs/reviews/private-alpha-release-acceptance.md`. The owner requested preparing the checklist for later on 2026-12-13; live testing is deferred. `docs/operations/private-owner-setup.md` now documents setup, trusted-LAN phone access, private permissions, backup/restore, upgrade, rollback, and troubleshooting. The backup CLI and restore coverage pass. Queue defaults bound outstanding work to 128 frames and settled history to 1,024 IDs; no automatic durable-history deletion is implemented. The 300-run temporary-SQLite soak recovered 100 injected failures and 138 pending-sequence restarts across 15,827 attempts with no cadence violations or stalls. Its 2.93 days are virtual time, not multi-day wall-clock/hardware uptime.

- Write and exercise fresh-owner setup, private network/controller access, configuration, token handling, backup/restore, upgrade, troubleshooting, and rollback instructions. The supplied harness binds to loopback; a real phone access path still needs a supported procedure.
- Define session/receipt/outbox retention and queue memory bounds; verify a long soak, restart cadence, and ordered recovery without unattended loops.
- Prove Quiet Hours blocking and recovery. Record supported handling for competing scheduled content and manual messages; if reversible pause controls are unavailable, document the operator procedure and limitation. Never start a write war.
- Run the current-game checklist in `docs/hardware/private-playable-acceptance.md` on simulator, Digital Flagship, and physical Flagship; record observations and gaps for each target. Historical transition-gate Digital deferral does not waive the final release matrix.
- Exercise restart during a reveal, blocked retry after restart, disconnect, two controllers, new-game takeover, and terminal-state recovery. Verify black/white shell contrast, board-only legibility, and cadence/pacing.

Exit: a fresh owner can operate private mode without Vestaboard+, restore a backup, and recover supported failures; dated acceptance and soak evidence closes every Slice 9 criterion. Local API remains optional and cannot block Cloud private alpha.

### 3. Finish content-beta balance and polish

- Review policy-specific complete-run distributions with the owner and choose desired difficulty/class disparity before changing stats or danger values. Keep readiness and complete-run metrics separate.
- Review remaining automated-only branches: Library ambush; Prisoner Free injury/death; Hole Reach/cache/injury; failed guardian bypass and guardian HP after Run; Lost Soul cross-run replacement/persistence. Review the Blades `ONE MISSTEP CAN KILL` warning in Board Lab.
- Resolve any findings from room-distance, accessibility, complete-run duration, and mechanical pacing checks.
- Revisit Call for Help, Fresh Bread, and Loved-One Apparition with the owner. They are deferred seeds, not approved mechanics or private-alpha blockers. Agree beta scope before authoring them.

Exit: owner approves the balance/polish evidence and explicitly accepts or defers remaining content scope. No silent retuning or expansion of the closed alpha event roster.

### 4. Optional watch mode (Slice 10)

After private alpha, implement the approved lightly weighted class-aware policy over ordinary legal commands, visible start/stop, Quiet Hours, ordinary cadence, and a hard command limit. Stop at one death/victory and verify manual stop/restart safety. Simulation policies already present are test infrastructure, not this feature.

Exit: a bounded physical watch run and automated stop/legality tests pass. This is optional for private completion.

### 5. Marketplace discovery and delivery (Gate F / Slice 11)

Obtain Vestaboard's answers about installation/authentication, interactive input, cadence, session arbitration, review, privacy, support, and supported hardware. Record dated sources and ADRs before selecting hosting, multi-tenant persistence, or installation architecture. Do not assume deprecated Subscription API behavior.

Then implement only the confirmed adapter, customer isolation, controller entry, deployment, privacy/retention, support, and installation/uninstallation paths; retain private Cloud mode from the shared engine and renderer. Run a marketplace-specific acceptance/review checklist and submit only through the confirmed process.

Exit: Vestaboard approves the candidate and the confirmed distribution requirements are met. If unavailable, record the external dependency; private release can still be complete.
