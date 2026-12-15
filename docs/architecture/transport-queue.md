# Transport queue semantics

Reviewed 2026-12-13. The in-memory output worker and durable SQLite presentation outbox provide ordered recovery, not exactly-once physical display.

- One queue owns one board transport and allows one write attempt in flight.
- A nonzero transport cadence delays the first attempt by a full interval. This conservative startup guard avoids writing immediately after an unknown pre-restart or external write.
- Essential frames are FIFO barriers and are never coalesced.
- A replaceable frame may supersede only a pending frame with the same key after the latest unresolved essential barrier.
- Retry attempts reuse the same frozen, validated layout. They observe cadence, exponential backoff, and a longer `Retry-After` value.
- After an ambiguous Cloud send, the queue waits through the write interval, reads the current board, and treats an exact layout match as reconciled. If it does not match, retry remains possible.
- Terminal failure blocks the head of the queue. `whenQuiescent()` observes delivered or blocked state; `whenIdle()` means no pending, in-flight, or blocked records remain.
- Abort outcomes report whether an attempted write may already have been delivered.

Cloud has no documented idempotency key or delivery-status endpoint. A current-layout match cannot prove which actor wrote it, whether a transient frame was observed, or whether the same layout appeared earlier. Delivery is therefore ordered and at-least-once under ambiguity.

The worker queue is in memory; semantic presentation intents, session state, and command receipts are durable in SQLite. The presentation coordinator re-renders pending intents in sequence order on reconnect. Blocked delivery requires explicit Retry Board, including after a process restart. Stable acknowledgement unlocks input; accepting a game command and recording its intents is transactional.

The last write-attempt timestamp is not durably restored by the worker. Instead a fresh Cloud queue waits one full cadence interval before its first attempt. This conservative restart guard is distinct from restoring an exact deadline. Same-session dispatches coalesce. Local feature-branch ownership work persists one active session per private database and serializes drains across sessions. A new owner waits for an old in-flight delivery to settle, skips remaining old frames, and clears an old blocked head without resetting cadence. Ownership is checked before each frame and before acknowledgement; repository mutations reject superseded sessions transactionally. Old pending intents remain diagnostic history and are never dispatched after takeover. Worker retention is now bounded: defaults are 128 outstanding frames and 1,024 settled IDs; overflow rejects new work, and old settled IDs are evicted. Duplicate-ID protection is limited to that recent worker history; durable command receipts and intent status remain authoritative. A 300-run offline soak used a 32-frame history limit, recovered 100 failures and 138 pending-sequence restarts, and observed no cadence violations/stalls. This is virtual-time evidence, not hardware uptime. This is a single-process worker contract, not a distributed board lock.

Uncommitted Cloud changes on `codex/session-lifecycle` accept `status: success` as well as `ok` and classify send HTTP 409 as ambiguous, allowing exact-current-layout reconciliation. They are not yet merged release behavior. See the dated project review for verification status.

An explicit **Show Current Board** request with no pending intents appends one stable-view intent and locks input transactionally. The coordinator drains it through ordinary cadence; no game command, intro, or roll is replayed. Existing pending sequences take precedence and are not duplicated.
