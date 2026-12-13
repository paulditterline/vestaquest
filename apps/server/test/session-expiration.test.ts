import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { addUtcMonths } from '../src/session-service.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SessionIdSchema,
  CommandSessionRequestSchema,
} from '@vestaquest/contracts';
import { createRun } from '@vestaquest/game';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SESSION_EXPIRATION,
  InMemorySessionRepository,
  SessionExpiredError,
  SessionService,
  SqliteSessionRepository,
  buildHttpServer,
  type SessionRepository,
  type SessionDisplayStatus,
} from '../src/index.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function harness(
  repository: SessionRepository = new InMemorySessionRepository(),
) {
  let now = 1_000;
  let id = 0;
  const service = new SessionService({
    repository,
    clock: { now: () => now },
    ids: {
      nextSessionId: () => `expiry-session-${++id}`,
      nextReceiptId: () => `expiry-receipt-${++id}`,
      nextPresentationId: () => `expiry-presentation-${++id}`,
    },
    seeds: { nextSeed: () => 1 },
  });
  return {
    repository,
    service,
    at: (value: number) => {
      now = value;
    },
  };
}

// Isolate the expiry policy from the game rules using persisted display states.
async function savedSession(status: SessionDisplayStatus) {
  const context = harness();
  const sessionId = SessionIdSchema.parse('saved-expiry-session');
  const state = createRun(1);
  await context.repository.create(
    {
      sessionId,
      state:
        status === 'complete'
          ? {
              ...state,
              phase: {
                kind: 'death',
                heroClass: 'warrior',
                cause: 'THE DARK',
                roomsFound: 1,
                enemiesSlain: 0,
                roomsUntilExit: 8,
              },
            }
          : state,
      displayStatus: status,
      nextPresentationSequence: 0,
      createdAtMs: 1_000,
      updatedAtMs: 1_000,
      lastChoiceAtMs: 1_000,
      ...(status === 'complete' ? { completedAtMs: 1_000 } : {}),
    },
    [],
  );
  return { ...context, sessionId };
}

describe('owner-approved expiry policy', () => {
  it.each(['locked', 'ready', 'blocked', 'complete'] as const)(
    'allows access just before the %s deadline without renewing on read',
    async (status) => {
      const { service, repository, at, sessionId } = await savedSession(status);
      const limit =
        status === 'complete'
          ? addUtcMonths(1_000, DEFAULT_SESSION_EXPIRATION.completedMonths) -
            1_000
          : DEFAULT_SESSION_EXPIRATION.unfinishedIdleMs;
      at(1_000 + limit - 1);
      await expect(service.getSession(sessionId)).resolves.toMatchObject({
        sessionId,
      });
      expect((await repository.get(sessionId))?.updatedAtMs).toBe(1_000);
      at(1_000 + limit);
      await expect(service.getSession(sessionId)).rejects.toBeInstanceOf(
        SessionExpiredError,
      );
    },
  );

  it.each(['locked', 'ready', 'blocked', 'complete'] as const)(
    'expires %s exactly at its idle deadline without deleting or renewing it',
    async (status) => {
      const { service, repository, at, sessionId } = await savedSession(status);
      const before = await repository.get(sessionId);
      const limit =
        status === 'complete'
          ? addUtcMonths(1_000, DEFAULT_SESSION_EXPIRATION.completedMonths) -
            1_000
          : DEFAULT_SESSION_EXPIRATION.unfinishedIdleMs;
      at(1_000 + limit);
      await expect(service.getSession(sessionId)).rejects.toBeInstanceOf(
        SessionExpiredError,
      );
      expect(await repository.get(sessionId)).toEqual(before);
    },
  );

  it('does not let reading a session extend its lifetime across SQLite restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'vestaquest-expiry-'));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, 'sessions.sqlite');
    const first = new SqliteSessionRepository(path);
    try {
      const context = harness(first);
      const { sessionId } = await context.service.createSession();
      context.at(2_000);
      await context.service.getSession(sessionId);
      await first.close();
      const reopened = new SqliteSessionRepository(path);
      cleanups.push(() => reopened.close());
      const restarted = harness(reopened);
      expect((await reopened.get(sessionId))?.updatedAtMs).toBe(1_000);
      const pending = await reopened.listPresentationIntents(sessionId);
      restarted.at(1_000 + DEFAULT_SESSION_EXPIRATION.unfinishedIdleMs);
      await expect(
        restarted.service.getSession(sessionId),
      ).rejects.toBeInstanceOf(SessionExpiredError);
      expect(await reopened.listPresentationIntents(sessionId)).toEqual(
        pending,
      );
      expect((await reopened.get(sessionId))?.updatedAtMs).toBe(1_000);
    } finally {
      await first.close();
    }
  });

  it('rejects expired reads, commands, and board retries with HTTP 410 and no mutation or dispatch', async () => {
    const { repository, service, at } = harness();
    const { sessionId } = await service.createSession();
    await service.acknowledgeDisplayed(sessionId, 0);
    const before = await repository.get(sessionId);
    const intents = await repository.listPresentationIntents(sessionId);
    const dispatch = vi.fn();
    const retry = vi.fn();
    const server = buildHttpServer({
      sessionService: service,
      presentationDispatcher: { dispatch, retry },
    });
    cleanups.push(() => server.close());
    at(1_000 + DEFAULT_SESSION_EXPIRATION.unfinishedIdleMs);
    const responses = [
      await server.inject({
        method: 'GET',
        url: `/api/sessions/${sessionId}?protocolVersion=1`,
      }),
      await server.inject({
        method: 'POST',
        url: `/api/sessions/${sessionId}/commands`,
        payload: {
          protocolVersion: 1,
          sessionId,
          idempotencyKey: 'expired-choice',
          expectedViewVersion: 0,
          command: { type: 'choose', choice: 1 },
        },
      }),
      await server.inject({
        method: 'POST',
        url: `/api/sessions/${sessionId}/display/retry`,
        payload: { protocolVersion: 1, sessionId },
      }),
    ];
    for (const response of responses) {
      expect(response.statusCode).toBe(410);
      expect(response.json()).toMatchObject({
        error: { code: 'session-expired' },
      });
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
    expect(await repository.get(sessionId)).toEqual(before);
    expect(await repository.listPresentationIntents(sessionId)).toEqual(
      intents,
    );
  });
});

it.each([
  ['2026-08-31T14:30:00Z', '2027-02-28T14:30:00Z'],
  ['2027-08-31T14:30:00Z', '2028-02-29T14:30:00Z'],
  ['2026-12-13T14:30:00Z', '2027-06-13T14:30:00Z'],
])(
  'expires a completed run six calendar months after %s at %s',
  (start, deadline) => {
    expect(addUtcMonths(Date.parse(start), 6)).toBe(Date.parse(deadline));
  },
);

it('renews unfinished expiry only for an accepted player choice, not reads, duplicate choices, retries, or display acknowledgement', async () => {
  const { service, repository, at } = harness();
  const { sessionId } = await service.createSession();
  await service.acknowledgeDisplayed(sessionId, 0);
  at(5_000);
  const request = CommandSessionRequestSchema.parse({
    protocolVersion: 1,
    sessionId,
    idempotencyKey: 'renew-choice',
    expectedViewVersion: 0,
    command: { type: 'choose', choice: 1 },
  });
  await service.submitCommand(request);
  expect((await repository.get(sessionId))?.lastChoiceAtMs).toBe(5_000);
  at(6_000);
  await service.acknowledgeDisplayed(sessionId, 1);
  await service.submitCommand(request);
  await service.getSession(sessionId);
  await service.refreshDisplay(sessionId);
  await service.markDisplayBlocked(sessionId, 1);
  expect((await repository.get(sessionId))?.lastChoiceAtMs).toBe(5_000);
  at(5_000 + DEFAULT_SESSION_EXPIRATION.unfinishedIdleMs);
  await expect(service.getSession(sessionId)).rejects.toBeInstanceOf(
    SessionExpiredError,
  );
});

it('migrates choice activity from accepted receipts rather than a legacy read-renewed timestamp', async () => {
  const directory = await mkdtemp(
    join(tmpdir(), 'vestaquest-expiry-migration-'),
  );
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'sessions.sqlite');
  const first = new SqliteSessionRepository(path);
  const context = harness(first);
  const { sessionId } = await context.service.createSession();
  await context.service.acknowledgeDisplayed(sessionId, 0);
  context.at(3_000);
  await context.service.submitCommand(
    CommandSessionRequestSchema.parse({
      protocolVersion: 1,
      sessionId,
      idempotencyKey: 'migration-choice',
      expectedViewVersion: 0,
      command: { type: 'choose', choice: 1 },
    }),
  );
  await first.close();
  const legacy = new DatabaseSync(path);
  legacy.exec(
    'ALTER TABLE sessions DROP COLUMN last_choice_at_ms; ALTER TABLE sessions DROP COLUMN completed_at_ms; DELETE FROM schema_migrations WHERE version = 4; UPDATE sessions SET updated_at_ms = 9999;',
  );
  legacy.close();
  const migrated = new SqliteSessionRepository(path);
  cleanups.push(() => migrated.close());
  expect((await migrated.get(sessionId))?.lastChoiceAtMs).toBe(3_000);
  const restarted = harness(migrated);
  restarted.at(3_000 + DEFAULT_SESSION_EXPIRATION.unfinishedIdleMs);
  await expect(restarted.service.getSession(sessionId)).rejects.toBeInstanceOf(
    SessionExpiredError,
  );
});

it('does not extend completed expiry when its stable board is redrawn or acknowledged', async () => {
  const { service, repository, at, sessionId } = await savedSession('complete');
  const deadline = addUtcMonths(1_000, 6);
  at(deadline - 1);
  await service.refreshDisplay(sessionId);
  await service.acknowledgeDisplayed(sessionId, 0);
  await service.getSession(sessionId);
  expect((await repository.get(sessionId))?.completedAtMs).toBe(1_000);
  at(deadline);
  await expect(service.getSession(sessionId)).rejects.toBeInstanceOf(
    SessionExpiredError,
  );
});
