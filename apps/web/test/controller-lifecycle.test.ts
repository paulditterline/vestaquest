import { SessionIdSchema } from '@vestaquest/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  InMemorySessionRepository,
  SessionService,
  buildHttpServer,
} from '../../server/src/index.js';
import { ControllerPanel } from '../src/Controller.js';
import { ControllerClient } from '../src/controller-client.js';
import { FetchControllerApi } from '../src/http-controller-api.js';
import { resolveControllerSession } from '../src/controller-session.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function harness() {
  let now = 1_000;
  let id = 0;
  const repository = new InMemorySessionRepository();
  const service = new SessionService({
    repository,
    clock: { now: () => now },
    expiration: { unfinishedIdleMs: 10_000, completedMonths: 6 },
    ids: {
      nextSessionId: () => `lifecycle-session-${++id}`,
      nextReceiptId: () => `lifecycle-receipt-${++id}`,
      nextPresentationId: () => `lifecycle-presentation-${++id}`,
    },
    seeds: { nextSeed: () => 1 },
  });
  const server = buildHttpServer({ sessionService: service });
  cleanups.push(() => server.close());
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await server.inject({
      method: init?.method === 'POST' ? 'POST' : 'GET',
      url:
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
      headers: { 'Content-Type': 'application/json' },
    });
    return new Response(response.body, { status: response.statusCode });
  };
  const api = new FetchControllerApi({ fetch });
  let keys = 0;
  const phone = () =>
    new ControllerClient({
      api,
      idempotencyKey: () => `phone-command-${++keys}`,
    });
  return {
    repository,
    service,
    api,
    phone,
    at: (value: number) => {
      now = value;
    },
  };
}

function panel(client: ControllerClient) {
  return renderToStaticMarkup(
    createElement(ControllerPanel, {
      snapshot: client.getSnapshot(),
      onChoose: () => undefined,
      onReconnect: () => undefined,
      onNewSession: () => undefined,
      onRetryDisplay: () => undefined,
    }),
  );
}

describe('controller lifecycle across real HTTP contracts', () => {
  it.each(['expired', 'missing', 'replaced'] as const)(
    'explains %s without stale choices or a futile reconnect, then supports New Game',
    async (failure) => {
      const { service, phone, at } = harness();
      const created = await service.createSession();
      await service.acknowledgeDisplayed(created.sessionId, 0);
      const client = phone();
      await client.connect(created.sessionId);
      if (failure === 'expired') at(11_000);
      if (failure === 'replaced') await service.createSession();
      await client.connect(
        failure === 'missing'
          ? SessionIdSchema.parse('missing-session')
          : created.sessionId,
      );
      expect(client.getSnapshot().connection).toBe(failure);
      expect(client.getSnapshot().view).toBeUndefined();
      const html = panel(client);
      expect(html).toContain('New Game');
      expect(html).not.toContain('Reconnect');
      expect(html).not.toContain('aria-label="Choices"');
      expect(html).toContain(
        failure === 'missing'
          ? 'could not be found'
          : failure === 'expired'
            ? 'has expired'
            : 'taken over',
      );
      await client.startNew();
      expect(client.getSnapshot().connection).toBe('connected');
      expect(client.getSnapshot().sessionId).not.toBe(created.sessionId);
    },
  );

  it('clears choices when a command discovers takeover', async () => {
    const { service, phone } = harness();
    const created = await service.createSession();
    await service.acknowledgeDisplayed(created.sessionId, 0);
    const client = phone();
    await client.connect(created.sessionId);
    await service.createSession();
    await client.choose(1);
    expect(client.getSnapshot()).toEqual({
      connection: 'replaced',
      sessionId: created.sessionId,
    });
  });

  it('explains a replaced blocked session when Retry Board is requested', async () => {
    const { service, phone } = harness();
    const created = await service.createSession();
    await service.markDisplayBlocked(created.sessionId, 0);
    const client = phone();
    await client.connect(created.sessionId);
    await service.createSession();
    await client.retryDisplay();
    expect(client.getSnapshot()).toEqual({
      connection: 'replaced',
      sessionId: created.sessionId,
    });
  });

  it('joins the explicitly linked session on a second phone and accepts simultaneous choices only once', async () => {
    const { service, repository, phone } = harness();
    const created = await service.createSession();
    await service.acknowledgeDisplayed(created.sessionId, 0);
    const linked = resolveControllerSession(
      `?mode=controller&session=${created.sessionId}`,
      'some-other-stored-session',
    );
    expect(linked.status).toBe('resume');
    if (linked.status !== 'resume') throw new Error('Expected linked session');
    const one = phone();
    const two = phone();
    await Promise.all([
      one.connect(created.sessionId),
      two.connect(linked.sessionId),
    ]);
    await Promise.all([one.choose(1), two.choose(2)]);
    expect((await repository.get(created.sessionId))?.state.revision).toBe(1);
    expect(one.getSnapshot().view?.display.status).toBe('locked');
    expect(two.getSnapshot().view?.display.status).toBe('locked');
    expect(await repository.getActiveSessionId()).toBe(created.sessionId);
    await service.acknowledgeDisplayed(created.sessionId, 1);
    await two.connect();
    expect(two.getSnapshot().view?.display.status).toBe('ready');
  });
});
