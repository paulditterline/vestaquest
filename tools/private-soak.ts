import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFlagshipLayout } from '../packages/board/src/index.js';
import { CommandSessionRequestSchema } from '../packages/contracts/src/index.js';
import {
  CHOICE_IDS,
  deriveView,
  getTopology,
  getRoom,
  shortestRoomPath,
} from '../packages/game/src/index.js';
import {
  BoardOutputQueue,
  TransportError,
  type BoardTransport,
} from '../packages/transport/src/index.js';
import {
  PresentationCoordinator,
  SessionService,
  SqliteSessionRepository,
} from '../apps/server/src/index.js';

const runs = Number(process.argv[2] ?? 300);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 3_000)
  throw new Error('Soak run count must be 1–3000.');
const directory = await mkdtemp(join(tmpdir(), 'vestaquest-soak-'));
const path = join(directory, 'sessions.sqlite');
let now = 1_000_000;
let lastAttempt = Number.NEGATIVE_INFINITY;
let writes = 0;
let failures = 0;
let restarts = 0;
let commands = 0;
let id = 0;
let seed = 0;
let highWater = 0;
let current = createFlagshipLayout();
const outcomes = { victory: 0, death: 0 };
const transport: BoardTransport = {
  boardId: 'offline-soak',
  capabilities: {
    kind: 'memory',
    geometry: { rows: 6, columns: 22 },
    minimumWriteIntervalMs: 16_000,
    quietHours: 'not-applicable',
    transitions: { scope: 'none' },
  },
  readCurrent: () =>
    Promise.resolve({ layout: current, messageId: `soak-${writes}` }),
  send: (layout) => {
    if (now - lastAttempt < 16_000) throw new Error('Cadence violation');
    lastAttempt = now;
    writes++;
    if (writes % 157 === 0) {
      failures++;
      return Promise.reject(
        new TransportError({
          operation: 'send',
          kind: 'server',
          retryable: false,
          deliveryCertainty: 'not-sent',
        }),
      );
    }
    current = layout;
    return Promise.resolve({ messageId: `soak-${writes}`, acceptedAtMs: now });
  },
};
let repository = new SqliteSessionRepository(path);
function worker() {
  const service = new SessionService({
    repository,
    clock: { now: () => now },
    ids: {
      nextSessionId: () => `soak-session-${++id}`,
      nextReceiptId: () => `soak-receipt-${++id}`,
      nextPresentationId: () => `soak-frame-${++id}`,
    },
    seeds: { nextSeed: () => ++seed },
  });
  const queue = new BoardOutputQueue(transport, {
    maximumSettledFrames: 32,
    maxAttempts: 1,
    clock: {
      now: () => now,
      sleepUntil: (deadline) => {
        now = Math.max(now, deadline);
        return Promise.resolve();
      },
    },
  });
  const coordinator = new PresentationCoordinator({
    shell: 'black',
    queue,
    repository,
    service,
  });
  return { service, queue, coordinator };
}
let active = worker();
try {
  for (let run = 0; run < runs; run++) {
    const { sessionId } = await active.service.createSession();
    for (let step = 0; step <= 100; step++) {
      const delivery = await active.coordinator.dispatch(sessionId);
      if (delivery.status === 'blocked') {
        const retried = await active.coordinator.retry(sessionId);
        if (retried.status !== 'displayed') throw new Error('Recovery failed');
      }
      await active.queue.whenIdle();
      highWater = Math.max(highWater, active.queue.retainedFrameCount);
      if (active.queue.retainedFrameCount > 32)
        throw new Error('Queue history exceeded bound');
      const stored = await repository.get(sessionId);
      if (!stored) throw new Error('Missing soak session');
      const view = deriveView(stored.state);
      if (
        (await repository.listPresentationIntents(sessionId)).some(
          (intent) => intent.status !== 'delivered',
        )
      )
        throw new Error('Outbox was not drained in order');
      if (view.kind === 'victory' || view.kind === 'death') {
        outcomes[view.kind]++;
        break;
      }
      if (step === 100) throw new Error(`Command limit hit for run ${run + 1}`);
      let choice = view.choices[0];
      if (view.kind === 'class-select') choice = view.choices[run % 3];
      else if (
        view.kind === 'exploration' &&
        stored.state.phase.kind === 'exploration'
      ) {
        const dungeon = stored.state.phase.dungeon;
        const topology = getTopology(dungeon.topologyId);
        const next = shortestRoomPath(
          topology,
          dungeon.currentRoomId,
          dungeon.exitRoomId,
        )[1];
        const room = getRoom(topology, dungeon.currentRoomId);
        const direction = Object.entries(room.connections).find(
          ([, edge]) => edge?.kind === 'room' && edge.roomId === next,
        )?.[0];
        choice = view.choices.find(({ label }) => label === direction);
      } else if (view.kind === 'exit')
        choice =
          view.choices.find(({ id }) => id === CHOICE_IDS.exitBypass) ??
          view.choices[0];
      else if (view.kind === 'combat')
        choice =
          view.choices.find(({ id }) => id === CHOICE_IDS.smash) ??
          view.choices.find(({ id }) => id === CHOICE_IDS.attack);
      else if (view.kind === 'event')
        choice =
          view.choices.find(({ label }) => label === 'LEAVE') ??
          view.choices[0];
      if (!choice) throw new Error(`No legal soak choice for ${view.kind}`);
      const result = await active.service.submitCommand(
        CommandSessionRequestSchema.parse({
          protocolVersion: 1,
          sessionId,
          idempotencyKey: `soak-command-${++commands}`,
          expectedViewVersion: view.revision,
          command: { type: 'choose', choice: choice.number },
        }),
      );
      if (result.kind !== 'response' || result.response.outcome !== 'accepted')
        throw new Error('Soak command rejected');
      if (commands % 37 === 0) {
        active.queue.close();
        await repository.close();
        repository = new SqliteSessionRepository(path);
        active = worker();
        restarts++;
      }
    }
  }
  process.stdout.write(
    JSON.stringify({
      runs,
      outcomes,
      commands,
      writes,
      recoveredFailures: failures,
      pendingSequenceRestarts: restarts,
      maximumRetainedFrames: highWater,
      virtualDays: (now - 1_000_000) / 86_400_000,
      cadenceViolations: 0,
      stalled: 0,
    }) + '\n',
  );
} finally {
  active.queue.close({ abort: true });
  await repository.close();
  await rm(directory, { recursive: true, force: true });
}
