# Private-owner setup and operation

Updated 2026-12-13. This is the current single-owner development deployment, not a packaged installer or marketplace service. Node 22.23.1 is the pinned minimum; the database backup tool uses its built-in SQLite backup API. No Vestaboard+ subscription is a technical prerequisite for private Cloud mode. Keep one database, process, and output worker per board.

## Install and verify without moving flaps

From the repository root:

```sh
nvm use
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
```

Start with `npm run dev`. Open `http://127.0.0.1:5173/?mode=play&shell=black` to play against the memory board. The ordinary dev command never loads a live transport. Changing `.env` alone cannot turn it into physical output. The default database is `.vestaquest/sessions.sqlite`; use `VESTAQUEST_DATABASE_PATH` to select another private path, and use a separate database for experiments that must not replace the saved real-board session.

The production build is validated by `npm run check`; the supplied launch composition still runs through the development server. Do not publish the Vite server or the unauthenticated private API on the internet.

## Phone on the same trusted network

The session API remains bound to `127.0.0.1:8787`. To allow a phone to reach the controller, expose only the Vite proxy on the host's specific LAN address. Use a trusted home network; anyone able to access this private interface can start a game or submit choices. It has no account authentication. Do not port-forward it or use a public tunnel.

In terminal 1, start only the server:

```sh
umask 077
npm run dev:server
```

In terminal 2, replace `192.168.1.25` with this computer's LAN address:

```sh
npm exec --workspace @vestaquest/web -- vite --host 192.168.1.25 --port 5173 --strictPort
```

Open `http://192.168.1.25:5173/?mode=play&shell=black` on the computer and start one game. Right-click or long-press **Link to this game** and copy the link; open it on the phone on the same network. The link uses the LAN host and joins the existing session, rather than creating another game. A second phone can use that same link. Keep links private. Starting New Game from either phone takes over for all controllers of the previous run.

If the phone cannot connect, check the computer's LAN address, firewall permission for this specific network, matching Wi-Fi, and wireless client isolation. `127.0.0.1` on a phone refers to the phone itself. Do not open a new server port to the internet to troubleshoot it. LAN transport and proxy behavior can be checked locally, but actual phone reachability depends on the owner's network and needs owner acceptance.

Stop both terminals with Ctrl-C. Do not simultaneously run `npm run dev`, which would start another server on the same ports.

## Select a live board deliberately

First complete local checks and read `../hardware/private-playable-acceptance.md`. Put the target-specific development token and exact write acknowledgements from `.env.example` into a private ignored `.env`. Keep token values out of shell commands, screenshots, chat, logs, and URLs. Restrict `.env` and the database to the owner (`umask 077` before creating them); restrict an existing `.vestaquest` directory and database permissions if they were created with broader defaults.

For a laptop-only physical session use `npm run dev:physical -- --shell black`. For the LAN procedure above, terminal 1 can instead run:

```sh
node --env-file-if-exists=.env --import tsx apps/server/src/dev.ts --live --target physical --shell black
```

Keep terminal 2 as above. To test Digital Flagship, replace `physical` with `digital` and configure the Digital credential. Choose only the correct target, database, and shell. Never run both targets against one database. The game preserves the owner's transition preference and never requests a forced write. Cloud cadence defaults to 16 seconds and cannot be configured below 15 seconds.

Schedule a deliberate test window. Inspect competing scheduled content before starting. If supported owner controls let you pause a channel, record and restore its prior state afterward; VestaQuest does not automatically pause channels. Stop and resolve conflicts instead of repeatedly retrying. Quiet Hours blocking/recovery must be observed deliberately before release; lack of forced writes is not a completed physical test.

## Backup, verify, restore, and upgrade

Use the pinned runtime. The backup command makes a consistent SQLite snapshot, verifies integrity and foreign keys, applies mode 0600, and refuses to overwrite an existing destination. It contains sessions, receipts, outbox, active board owner, and Lost Soul memory, but no board token. Keep backups outside the repository and private. The destination directory must already exist.

```sh
npm run database -- verify .vestaquest/sessions.sqlite
npm run database -- backup .vestaquest/sessions.sqlite /private/backup/location/vestaquest-before-upgrade.sqlite
```

The summary reports schema version and row counts, not game state or credentials. A structural integrity check is not a substitute for the engine's validated session reload. A missing source is an error; verification does not create or migrate it.

Before upgrading, stop the game, make a fresh backup, record `git rev-parse HEAD` and `node --version`, and retain the matching checkout and lockfile. Run `npm ci` and the complete checks on the new version. Starting it may migrate the working database. Migration 3 picks the most recently created session as the active owner (insertion order breaks timestamp ties). Migration 4 separates last accepted player choice and terminal completion timestamps from display/diagnostic updates; existing timestamps are reconstructed from accepted command receipts, falling back to creation when no choice exists. Resume the intended session and verify recovery in the simulator before a physical test. Existing uncommitted work must be preserved before changing checkouts.

To restore, stop both servers first. Verify the backup, then copy the current working database to a separately named private diagnostic file. Copy the verified backup to the configured database path and restrict its permissions to 0600. Restart with the desired compatible checkout and explicit session link. Do not overwrite a running database or mix it with `-wal`, `-shm`, or journal files from another snapshot. The current repository uses SQLite's default rollback journal, not WAL.

To roll back code after a failed upgrade, use the recorded checkout and its pre-upgrade database snapshot together. An older binary may reject a newer schema. Restoring a saved run intentionally returns it to the backup's point in time; do not play the live board until its current frame is synchronized. Pending durable output resumes on reconnect, while a stable saved session does not automatically rewrite a physically overwritten board. If another message has replaced a stable game frame, stop choosing and press **Show Current Board**. It queues only the current stable state, locks input until delivery, and does not repeat a command, intro, or roll. Resolve competing content first; do not redraw repeatedly against an active schedule. This resynchronization path still needs physical acceptance.

## Activity, storage, and troubleshooting

Owner-approved access expiry (2026-12-13): unfinished games expire one week after the last accepted player choice, or creation if no choice has been made. Completed games expire six calendar months after the terminal choice. Calendar months use UTC and clamp month-end dates (for example, August 31 plus six months becomes February 28 or 29). Reads, polling, duplicate/rejected choices, retries, board redraws, and display acknowledgements do not extend either deadline. Expiration is not deletion. Permanent missing/expired/replaced responses show specific controller messages and offer New Game; network/server errors show Reconnect. Invalid explicit links do not silently join another stored game. Successful confirmation removes an obsolete URL session request; when storage is unavailable, the current session stays in the URL for resume.

No automatic deletion of private session history is implemented. Access expiry leaves diagnostic records intact; automated archive/deletion remains separate future work. Monitor the database file and free disk space, keep private backups, and keep archive/deletion requirements separate from access expiry. Do not delete individual SQLite rows manually: owner, receipts, outbox, and run memory have relationships. Queue memory is bounded separately: 128 outstanding frames, with 1,024 settled IDs retained for recent duplicate protection. Durable receipt/outbox ordering remains authoritative after worker history eviction.

- **LOCKED:** wait for the stable frame. Cloud sequences can require several cadence intervals. Reconnect resumes pending output after restart.
- **BLOCKED:** inspect connectivity, Quiet Hours, and competing messages. Retry Board resumes pending frames without rerolling. Do not force delivery or create a write war.
- **GAME REPLACED:** another session owns the board; use its session link. New Game deliberately replaces it again.
- **GAME EXPIRED / GAME NOT FOUND:** check the session link or start a new run. Restoring an appropriate private backup is an operator action, not an automatic controller fallback.
- **OFFLINE:** ensure the server is running and proxy/phone access is correct, then Reconnect. A lost command response is ambiguous; reconnect to authoritative state before choosing again.
- **Corrupt database / unsupported schema:** stop. Preserve a private diagnostic copy and restore a verified compatible backup. Never discard the only copy merely to make startup succeed.

The offline transport soak is `npm run soak:private -- 300`. It uses temporary SQLite, virtual 16-second cadence, bounded commands, injected delivery failures, and pending-sequence restarts; it never reads `.env` or contacts Vestaboard. It checks software ordering and limits, not wall-clock uptime, physical flaps, active Quiet Hours, competing channels, or actual phone reachability. Record the hardware matrix separately before closing Slice 9.
