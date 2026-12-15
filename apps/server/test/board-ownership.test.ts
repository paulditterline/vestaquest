import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CommandSessionRequestSchema } from '@vestaquest/contracts';
import { BoardOutputQueue, MemoryBoardTransport } from '@vestaquest/transport';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  InMemorySessionRepository,
  PresentationCoordinator,
  SessionService,
  SessionSupersededError,
  SqliteSessionRepository,
  buildHttpServer,
  type SessionRepository,
} from '../src/index.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function databasePath() {
  const directory = await mkdtemp(join(tmpdir(), 'vestaquest-owner-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'sessions.sqlite');
}

function serviceFor(repository: SessionRepository) {
  let id = 0;
  return new SessionService({
    repository,
    clock: { now: () => 1_000 },
    ids: {
      nextSessionId: () => `owner-session-${++id}`,
      nextReceiptId: () => `owner-receipt-${++id}`,
      nextPresentationId: () => `owner-presentation-${++id}`,
    },
    seeds: { nextSeed: () => 1 },
  });
}

describe.each(['memory', 'sqlite'] as const)('%s board ownership', (kind) => {
  async function repositoryForTest() {
    if (kind === 'memory') return new InMemorySessionRepository();
    const repository = new SqliteSessionRepository(await databasePath());
    cleanups.push(() => repository.close());
    return repository;
  }

  it('atomically replaces the owner and rejects old reads, commands (including duplicates), and acknowledgements', async () => {
    const repository = await repositoryForTest();
    const service = serviceFor(repository);
    const first = await service.createSession();
    await service.acknowledgeDisplayed(first.sessionId, 0);
    const request = CommandSessionRequestSchema.parse({
      protocolVersion: 1,
      sessionId: first.sessionId,
      idempotencyKey: 'old-command',
      expectedViewVersion: 0,
      command: { type: 'choose', choice: 1 },
    });
    await service.submitCommand(request);
    const oldState = await repository.get(first.sessionId);
    const oldIntents = await repository.listPresentationIntents(
      first.sessionId,
    );
    const second = await service.createSession();
    expect(await repository.getActiveSessionId()).toBe(second.sessionId);
    await expect(service.getSession(first.sessionId)).rejects.toBeInstanceOf(
      SessionSupersededError,
    );
    await expect(service.submitCommand(request)).rejects.toBeInstanceOf(
      SessionSupersededError,
    );
    // Enforce ownership inside the transaction even if service validation raced takeover.
    await expect(
      repository.executeCommand(
        first.sessionId,
        request.idempotencyKey,
        'unused',
        () => {
          throw new Error('must not decide');
        },
      ),
    ).rejects.toBeInstanceOf(SessionSupersededError);
    await expect(
      service.acknowledgeDisplayed(first.sessionId, 1),
    ).rejects.toBeInstanceOf(SessionSupersededError);
    expect(await repository.get(first.sessionId)).toEqual(oldState);
    expect(await repository.listPresentationIntents(first.sessionId)).toEqual(
      oldIntents,
    );
    await expect(service.getSession(second.sessionId)).resolves.toMatchObject({
      view: { display: { status: 'locked' } },
    });
  });

  it('locks an explicit stable-board refresh without replaying a command or duplicating pending output', async () => {
    const repository = await repositoryForTest();
    const service = serviceFor(repository);
    const { sessionId } = await service.createSession();
    await service.acknowledgeDisplayed(sessionId, 0);
    const before = await repository.get(sessionId);
    await Promise.all([
      service.refreshDisplay(sessionId),
      service.refreshDisplay(sessionId),
    ]);
    const refreshed = await repository.get(sessionId);
    expect(refreshed?.state).toEqual(before?.state);
    expect(refreshed?.displayStatus).toBe('locked');
    expect(refreshed?.nextPresentationSequence).toBe(3);
    const pending = (
      await repository.listPresentationIntents(sessionId)
    ).filter((intent) => intent.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      sequence: 2,
      isStable: true,
      payload: { kind: 'game-view' },
    });
    await service.createSession();
    await expect(service.refreshDisplay(sessionId)).rejects.toBeInstanceOf(
      SessionSupersededError,
    );
  });

  it('reports a replaced run on HTTP reads, commands, and Retry Board without dispatching', async () => {
    const repository = await repositoryForTest();
    const service = serviceFor(repository);
    const old = await service.createSession();
    await service.createSession();
    const dispatch = vi.fn();
    const retry = vi.fn();
    const server = buildHttpServer({
      sessionService: service,
      presentationDispatcher: { dispatch, retry },
    });
    cleanups.push(() => server.close());
    const responses = [
      await server.inject({
        method: 'GET',
        url: `/api/sessions/${old.sessionId}?protocolVersion=1`,
      }),
      await server.inject({
        method: 'POST',
        url: `/api/sessions/${old.sessionId}/commands`,
        payload: {
          protocolVersion: 1,
          sessionId: old.sessionId,
          idempotencyKey: 'old-http-command',
          expectedViewVersion: 0,
          command: { type: 'choose', choice: 1 },
        },
      }),
      await server.inject({
        method: 'POST',
        url: `/api/sessions/${old.sessionId}/display/retry`,
        payload: { protocolVersion: 1, sessionId: old.sessionId },
      }),
    ];
    for (const response of responses) {
      expect(response.statusCode).toBe(410);
      expect(response.json()).toMatchObject({
        error: { code: 'session-superseded' },
      });
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
  });

  it('keeps the last concurrent creation as the only owner', async () => {
    const repository = await repositoryForTest();
    const service = serviceFor(repository);
    const created = await Promise.all([
      service.createSession(),
      service.createSession(),
      service.createSession(),
    ]);
    expect(await repository.getActiveSessionId()).toBe(created[2].sessionId);
    for (const old of created.slice(0, 2))
      await expect(service.getSession(old.sessionId)).rejects.toBeInstanceOf(
        SessionSupersededError,
      );
  });
});

it('persists takeover across SQLite restart and migrates an older database deterministically', async () => {
  const path = await databasePath();
  const first = new SqliteSessionRepository(path);
  const service = serviceFor(first);
  const old = await service.createSession();
  const current = await service.createSession();
  await first.close();
  const restarted = new SqliteSessionRepository(path);
  expect(await restarted.getActiveSessionId()).toBe(current.sessionId);
  await expect(
    serviceFor(restarted).getSession(old.sessionId),
  ).rejects.toBeInstanceOf(SessionSupersededError);
  await restarted.close();
  // Reproduce the v2 schema with existing sessions and tied creation times.
  const database = new DatabaseSync(path);
  database.exec(
    'DROP TABLE board_owner; ALTER TABLE sessions DROP COLUMN last_choice_at_ms; ALTER TABLE sessions DROP COLUMN completed_at_ms; DELETE FROM schema_migrations WHERE version >= 3;',
  );
  database.close();
  const migrated = new SqliteSessionRepository(path);
  cleanups.push(() => migrated.close());
  expect(await migrated.getActiveSessionId()).toBe(current.sessionId);
  await expect(
    serviceFor(migrated).getSession(current.sessionId),
  ).resolves.toMatchObject({ sessionId: current.sessionId });
});

it('does not replay old pending frames after takeover and process restart', async () => {
  const path = await databasePath();
  const first = new SqliteSessionRepository(path);
  const service = serviceFor(first);
  const old = await service.createSession();
  const current = await service.createSession();
  await first.close();
  const repository = new SqliteSessionRepository(path);
  cleanups.push(() => repository.close());
  const transport = new MemoryBoardTransport();
  const queue = new BoardOutputQueue(transport);
  cleanups.push(async () => {
    queue.close({ abort: true });
    await queue.whenIdle();
  });
  const restartedService = serviceFor(repository);
  const coordinator = new PresentationCoordinator({
    shell: 'black',
    queue,
    service: restartedService,
    repository,
  });
  expect((await coordinator.dispatch(old.sessionId)).status).toBe('superseded');
  expect((await coordinator.retry(old.sessionId)).status).toBe('superseded');
  expect(transport.attempts).toHaveLength(0);
  expect((await coordinator.dispatch(current.sessionId)).status).toBe(
    'displayed',
  );
  expect(transport.attempts).toHaveLength(2);
  expect(
    (await restartedService.getSession(current.sessionId)).view.display.status,
  ).toBe('ready');
  expect(
    (await repository.listPresentationIntents(old.sessionId)).every(
      (intent) => intent.status === 'pending',
    ),
  ).toBe(true);
});

it('preserves the Cloud-sized cadence deadline when clearing a superseded blocked head', async () => {
  let now = 0;
  const starts: number[] = [];
  const transport = new MemoryBoardTransport({
    minimumWriteIntervalMs: 15_000,
    onSend: () => {
      starts.push(now);
      if (starts.length === 1) throw new Error('old board write failed');
    },
  });
  const queue = new BoardOutputQueue(transport, {
    maxAttempts: 1,
    clock: {
      now: () => now,
      sleepUntil: (deadline) => {
        now = Math.max(now, deadline);
        return Promise.resolve();
      },
    },
  });
  cleanups.push(async () => {
    queue.close({ abort: true });
    await queue.whenIdle();
  });
  const repository = new InMemorySessionRepository();
  const service = serviceFor(repository);
  const coordinator = new PresentationCoordinator({
    shell: 'black',
    queue,
    service,
    repository,
  });
  const old = await service.createSession();
  expect((await coordinator.dispatch(old.sessionId)).status).toBe('blocked');
  const current = await service.createSession();
  expect((await coordinator.dispatch(current.sessionId)).status).toBe(
    'displayed',
  );
  expect(starts).toEqual([15_000, 30_000, 45_000]);
});

it('resumes a requested stable-board refresh after SQLite restart as exactly one frame', async () => {
  const path = await databasePath();
  const first = new SqliteSessionRepository(path);
  const service = serviceFor(first);
  const { sessionId } = await service.createSession();
  await service.acknowledgeDisplayed(sessionId, 0);
  const before = await first.get(sessionId);
  await service.refreshDisplay(sessionId);
  await first.close();
  const repository = new SqliteSessionRepository(path);
  cleanups.push(() => repository.close());
  const transport = new MemoryBoardTransport();
  const queue = new BoardOutputQueue(transport);
  cleanups.push(async () => {
    queue.close({ abort: true });
    await queue.whenIdle();
  });
  const restarted = serviceFor(repository);
  const coordinator = new PresentationCoordinator({
    shell: 'black',
    queue,
    service: restarted,
    repository,
  });
  expect((await restarted.getSession(sessionId)).view.display.status).toBe(
    'locked',
  );
  expect((await coordinator.dispatch(sessionId)).status).toBe('displayed');
  expect(transport.attempts).toHaveLength(1);
  expect((await repository.get(sessionId))?.state).toEqual(before?.state);
  expect((await restarted.getSession(sessionId)).view.display.status).toBe(
    'ready',
  );
});
