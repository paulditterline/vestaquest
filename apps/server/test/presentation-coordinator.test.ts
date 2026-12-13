import {
  renderGameView,
  renderHeroSplash,
  renderTitlePresentation,
  toNumericRows,
} from '@vestaquest/board';
import {
  CommandSessionRequestSchema,
  type SessionId,
} from '@vestaquest/contracts';
import {
  CHOICE_IDS,
  deriveTitlePresentation,
  deriveView,
} from '@vestaquest/game';
import {
  BoardOutputQueue,
  MemoryBoardTransport,
  TransportError,
  type MemoryTransportOptions,
} from '@vestaquest/transport';
import { describe, expect, it } from 'vitest';
import {
  InMemorySessionRepository,
  PresentationCoordinator,
  SessionService,
  type SessionIdFactory,
} from '../src/index.js';

function createHarness(onSend?: MemoryTransportOptions['onSend'], seed = 1) {
  let id = 0;
  let now = 1_000;
  const ids: SessionIdFactory = {
    nextSessionId: () => `session-${++id}`,
    nextReceiptId: () => `receipt-${++id}`,
    nextPresentationId: () => `presentation-${++id}`,
  };
  const repository = new InMemorySessionRepository();
  const service = new SessionService({
    repository,
    ids,
    clock: { now: () => now++ },
    seeds: { nextSeed: () => seed },
  });
  const transport = new MemoryBoardTransport(onSend ? { onSend } : {});
  const queue = new BoardOutputQueue(transport, {
    maxAttempts: 1,
    retryBackoffMs: 0,
  });
  const coordinator = new PresentationCoordinator({
    shell: 'black',
    queue,
    transitionTransport: transport,
    service,
    repository,
  });
  return { coordinator, queue, repository, service, transport };
}

function command(
  sessionId: SessionId,
  key: string,
  version: number,
  choice: number,
) {
  return CommandSessionRequestSchema.parse({
    protocolVersion: 1,
    sessionId,
    idempotencyKey: key,
    expectedViewVersion: version,
    command: { type: 'choose', choice },
  });
}

describe('PresentationCoordinator', () => {
  it('delivers title then class selection and unlocks only after the stable frame', async () => {
    let releaseStable!: () => void;
    let stableStarted!: () => void;
    const stableGate = new Promise<void>((resolve) => {
      releaseStable = resolve;
    });
    const sawStable = new Promise<void>((resolve) => {
      stableStarted = resolve;
    });
    const { coordinator, repository, service, transport } = createHarness(
      async (attempt) => {
        if (attempt.sequence === 2) {
          stableStarted();
          await stableGate;
        }
      },
    );
    const created = await service.createSession();

    const dispatch = coordinator.dispatch(created.sessionId);
    await sawStable;
    expect((await service.getSession(created.sessionId)).view.display).toEqual({
      status: 'locked',
      legalChoices: [],
    });
    releaseStable();
    const result = await dispatch;
    expect(result.status).toBe('displayed');
    expect(transport.attempts).toHaveLength(2);
    expect(toNumericRows(transport.attempts[0]!.layout)).toEqual(
      toNumericRows(
        renderTitlePresentation(deriveTitlePresentation(), 'black'),
      ),
    );
    const stored = await repository.get(created.sessionId);
    expect(toNumericRows(transport.attempts[1]!.layout)).toEqual(
      toNumericRows(renderGameView(deriveView(stored!.state))),
    );
    expect((await service.getSession(created.sessionId)).view.display).toEqual({
      status: 'ready',
      legalChoices: [1, 2, 3],
    });
    expect(
      (await repository.listPresentationIntents(created.sessionId)).map(
        (intent) => intent.status,
      ),
    ).toEqual(['delivered', 'delivered']);
  });

  it('delivers a command result and unlocks the next actionable view', async () => {
    const { coordinator, repository, service, transport } = createHarness();
    const created = await service.createSession();
    await coordinator.dispatch(created.sessionId);

    const submitted = await service.submitCommand(
      command(created.sessionId, 'choose-rogue', 0, 2),
    );
    expect(submitted.kind).toBe('response');
    expect(
      submitted.kind === 'response' && submitted.response.view.display.status,
    ).toBe('locked');

    await coordinator.dispatch(created.sessionId);
    expect(transport.attempts).toHaveLength(4);
    expect(toNumericRows(transport.attempts[2]!.layout)).toEqual(
      toNumericRows(renderHeroSplash('rogue', 'black')),
    );
    const stored = await repository.get(created.sessionId);
    expect(toNumericRows(transport.attempts[3]!.layout)).toEqual(
      toNumericRows(renderGameView(deriveView(stored!.state))),
    );
    expect((await service.getSession(created.sessionId)).view.display).toEqual({
      status: 'ready',
      legalChoices: [1, 2],
    });
  });

  it('delivers opposed rolls in order without changing board transitions', async () => {
    const { coordinator, repository, service, transport } = createHarness(
      undefined,
      10,
    );
    const created = await service.createSession();
    await coordinator.dispatch(created.sessionId);

    for (const [key, choiceId] of [
      ['class', CHOICE_IDS.warrior],
      ['north', CHOICE_IDS.north],
      ['north-again', CHOICE_IDS.north],
      ['enter-fight', CHOICE_IDS.east],
    ] as const) {
      const stored = await repository.get(created.sessionId);
      if (!stored) throw new Error('Missing session.');
      const view = deriveView(stored.state);
      const choice = view.choices.find(({ id }) => id === choiceId)?.number;
      if (!choice) throw new Error(`Missing choice ${choiceId}.`);
      await service.submitCommand(
        command(created.sessionId, key, stored.state.revision, choice),
      );
      await coordinator.dispatch(created.sessionId);
    }

    expect(
      transport.attempts.slice(-5).map(({ transition }) => transition),
    ).toEqual([
      { transition: 'classic', transitionSpeed: 'gentle' },
      { transition: 'classic', transitionSpeed: 'gentle' },
      { transition: 'classic', transitionSpeed: 'gentle' },
      { transition: 'classic', transitionSpeed: 'gentle' },
      { transition: 'classic', transitionSpeed: 'gentle' },
    ]);
    await expect(transport.getTransition()).resolves.toEqual({
      transition: 'classic',
      transitionSpeed: 'gentle',
    });
    expect((await service.getSession(created.sessionId)).view.display).toEqual({
      status: 'ready',
      legalChoices: [1, 2, 3],
    });
  });

  it('marks the display blocked when an output cannot be delivered', async () => {
    const failure = new TransportError({
      operation: 'send',
      kind: 'server',
      retryable: false,
      deliveryCertainty: 'not-sent',
    });
    const { coordinator, queue, service, transport } = createHarness(() => {
      throw failure;
    });
    const created = await service.createSession();

    const result = await coordinator.dispatch(created.sessionId);
    expect(result).toEqual({ status: 'blocked', deliveredIntentIds: [] });
    expect(transport.attempts).toHaveLength(1);
    expect((await service.getSession(created.sessionId)).view.display).toEqual({
      status: 'blocked',
      legalChoices: [],
    });
    queue.discardBlocked();
  });

  it('retries the blocked durable intent and resumes its ordered sequence', async () => {
    let fail = true;
    const failure = new TransportError({
      operation: 'send',
      kind: 'server',
      retryable: false,
      deliveryCertainty: 'not-sent',
    });
    const { coordinator, service, transport } = createHarness(() => {
      if (!fail) return;
      fail = false;
      throw failure;
    });
    const created = await service.createSession();

    expect(await coordinator.dispatch(created.sessionId)).toMatchObject({
      status: 'blocked',
    });
    const recovered = await coordinator.retry(created.sessionId);

    expect(recovered.status).toBe('displayed');
    expect(recovered.deliveredIntentIds).toHaveLength(2);
    expect(transport.attempts).toHaveLength(3);
    expect((await service.getSession(created.sessionId)).view.display).toEqual({
      status: 'ready',
      legalChoices: [1, 2, 3],
    });
  });

  it('coalesces concurrent dispatch and does not duplicate physical output', async () => {
    let releaseFirst!: () => void;
    const firstSend = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let sendCount = 0;
    const { coordinator, service, transport } = createHarness(async () => {
      sendCount += 1;
      if (sendCount === 1) await firstSend;
    });
    const created = await service.createSession();

    const first = coordinator.dispatch(created.sessionId);
    const second = coordinator.dispatch(created.sessionId);
    await Promise.resolve();
    releaseFirst();
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult).toEqual(secondResult);
    expect(transport.attempts).toHaveLength(2);
    expect((await coordinator.dispatch(created.sessionId)).status).toBe('idle');
    expect(transport.attempts).toHaveLength(2);
  });
});

describe('board takeover delivery', () => {
  it('waits for an in-flight old write, skips its remaining frames, then presents only the newest game', async () => {
    let release!: () => void;
    let started!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstAttempt = new Promise<void>((resolve) => {
      started = resolve;
    });
    const { service, coordinator, transport, repository } = createHarness(
      async (attempt) => {
        if (attempt.sequence === 1) {
          started();
          await held;
        }
      },
    );
    const old = await service.createSession();
    const draining = coordinator.dispatch(old.sessionId);
    await firstAttempt;
    const skipped = await service.createSession();
    const skippedDispatch = coordinator.dispatch(skipped.sessionId);
    const current = await service.createSession();
    const newDispatch = coordinator.dispatch(current.sessionId);
    expect(transport.attempts).toHaveLength(1);
    expect(
      (await service.getSession(current.sessionId)).view.display.status,
    ).toBe('locked');
    release();
    expect((await draining).status).toBe('superseded');
    expect((await skippedDispatch).status).toBe('superseded');
    expect((await newDispatch).status).toBe('displayed');
    expect(transport.attempts).toHaveLength(3); // one old in-flight, title + stable for newest
    expect(
      (await service.getSession(current.sessionId)).view.display.status,
    ).toBe('ready');
    expect((await repository.get(old.sessionId))?.displayStatus).toBe('locked');
    const attempts = transport.attempts.length;
    expect((await coordinator.retry(old.sessionId)).status).toBe('superseded');
    expect((await coordinator.dispatch(old.sessionId)).status).toBe(
      'superseded',
    );
    expect(transport.attempts).toHaveLength(attempts);
  });

  it('discards an old blocked head when New Game takes over without retrying it', async () => {
    const { service, coordinator, transport, queue } = createHarness(
      (attempt) => {
        if (attempt.sequence === 1)
          throw new TransportError({
            operation: 'send',
            kind: 'server',
            retryable: false,
            deliveryCertainty: 'not-sent',
          });
      },
    );
    const old = await service.createSession();
    expect((await coordinator.dispatch(old.sessionId)).status).toBe('blocked');
    expect(queue.blockedFrameId).toBeDefined();
    const current = await service.createSession();
    expect((await coordinator.dispatch(current.sessionId)).status).toBe(
      'displayed',
    );
    expect(queue.blockedFrameId).toBeUndefined();
    expect(transport.attempts).toHaveLength(3);
    expect(
      (await service.getSession(current.sessionId)).view.display.status,
    ).toBe('ready');
    expect((await coordinator.retry(old.sessionId)).status).toBe('superseded');
  });
});

it('explicitly redraws a stable game through Retry Board without replaying its intro or command', async () => {
  const { service, coordinator, transport, repository } = createHarness();
  const { sessionId } = await service.createSession();
  await coordinator.dispatch(sessionId);
  const before = await repository.get(sessionId);
  expect((await coordinator.retry(sessionId)).status).toBe('displayed');
  expect(transport.attempts).toHaveLength(3);
  expect((await repository.get(sessionId))?.state).toEqual(before?.state);
  expect(toNumericRows(transport.attempts[2]!.layout)).toEqual(
    toNumericRows(renderGameView(deriveView(before!.state))),
  );
});
