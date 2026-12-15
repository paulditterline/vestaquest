import {
  renderGameView,
  renderCombatNotice,
  renderEnemySplash,
  renderHeroSplash,
  renderVictoryDoorSplash,
  renderOpposedRollResult,
  renderOpposedRollScaffold,
  renderTitlePresentation,
  type BoardShell,
  type FlagshipLayout,
} from '@vestaquest/board';
import {
  type BoardOutputQueue,
  type DeliveryHandle,
  type DeliveryOutcome,
  type TransitionPreferenceTransport,
} from '@vestaquest/transport';
import type { SessionId } from '@vestaquest/contracts';
import {
  SessionSupersededError,
  type SessionRepository,
} from './repository.js';
import {
  SessionNotFoundError,
  type SessionService,
} from './session-service.js';
import type { PresentationIntent } from './types.js';

export type PresentationCoordinatorDependencies = Readonly<{
  shell: BoardShell;
  queue: BoardOutputQueue;
  transitionTransport?: TransitionPreferenceTransport;
  service: SessionService;
  repository: SessionRepository;
}>;

export type PresentationDispatchResult = Readonly<{
  status: 'idle' | 'displayed' | 'blocked' | 'superseded';
  deliveredIntentIds: readonly string[];
}>;

/**
 * Converts durable semantic presentation intents into ordered board frames.
 * Calls for one session are coalesced so two request paths cannot enqueue the
 * same pending sequence concurrently.
 */
export class PresentationCoordinator {
  readonly #shell: BoardShell;
  readonly #queue: BoardOutputQueue;
  readonly #service: SessionService;
  readonly #repository: SessionRepository;
  #tail: Promise<unknown> = Promise.resolve();
  #queueSessionId: SessionId | undefined;
  readonly #active = new Map<SessionId, Promise<PresentationDispatchResult>>();

  public constructor(dependencies: PresentationCoordinatorDependencies) {
    this.#shell = dependencies.shell;
    this.#queue = dependencies.queue;
    this.#service = dependencies.service;
    this.#repository = dependencies.repository;
  }

  public dispatch(sessionId: SessionId): Promise<PresentationDispatchResult> {
    return this.#schedule(sessionId, false);
  }

  #schedule(
    sessionId: SessionId,
    retry: boolean,
  ): Promise<PresentationDispatchResult> {
    const active = this.#active.get(sessionId);
    if (active) return active;

    const dispatch = this.#tail
      .then(async () => {
        if (!(await this.#ownsBoard(sessionId))) return this.#superseded();
        if (this.#queueSessionId !== sessionId) {
          // Earlier drains have settled before switching sessions. Preserve cadence.
          this.#queue.discardBlocked();
          this.#queueSessionId = sessionId;
        }
        if (retry) {
          const pending = (
            await this.#repository.listPresentationIntents(sessionId)
          ).filter((intent) => intent.status === 'pending');
          if (!(await this.#ownsBoard(sessionId))) return this.#superseded();
          if (pending.length === 0)
            await this.#service.refreshDisplay(sessionId);
          const blockedFrameId = this.#queue.blockedFrameId;
          if (
            blockedFrameId !== undefined &&
            !pending.some(({ id }) => id === blockedFrameId)
          ) {
            return Object.freeze({ status: 'blocked', deliveredIntentIds: [] });
          }
          if (blockedFrameId !== undefined) this.#queue.retryBlocked();
        }
        return this.#drain(sessionId);
      })
      .catch((error: unknown) => {
        if (error instanceof SessionSupersededError) return this.#superseded();
        throw error;
      })
      .finally(() => {
        if (this.#active.get(sessionId) === dispatch) {
          this.#active.delete(sessionId);
        }
      });
    this.#tail = dispatch.catch(() => undefined);
    this.#active.set(sessionId, dispatch);
    return dispatch;
  }

  public async retry(
    sessionId: SessionId,
  ): Promise<PresentationDispatchResult> {
    const session = await this.#repository.get(sessionId);
    if (!session) throw new SessionNotFoundError(sessionId);
    if (!(await this.#ownsBoard(sessionId))) return this.#superseded();
    return this.#schedule(sessionId, true);
  }

  async #drain(sessionId: SessionId): Promise<PresentationDispatchResult> {
    const session = await this.#repository.get(sessionId);
    if (!session) throw new SessionNotFoundError(sessionId);

    const intents = (await this.#repository.listPresentationIntents(sessionId))
      .filter((intent) => intent.status === 'pending')
      .sort((left, right) => left.sequence - right.sequence);
    if (intents.length === 0) {
      return Object.freeze({ status: 'idle', deliveredIntentIds: [] });
    }

    const deliveredIntentIds: string[] = [];
    for (const intent of intents) {
      if (!(await this.#ownsBoard(sessionId))) return this.#superseded();
      const outcome = await this.#deliver(intent);
      if (!(await this.#ownsBoard(sessionId))) return this.#superseded();
      if (!outcome || outcome.status !== 'delivered') {
        await this.#service.markDisplayBlocked(sessionId, intent.viewVersion);
        return Object.freeze({
          status: 'blocked',
          deliveredIntentIds: Object.freeze([...deliveredIntentIds]),
        });
      }

      deliveredIntentIds.push(intent.id);
      if (intent.isStable) {
        await this.#service.acknowledgeDisplayed(sessionId, intent.viewVersion);
      }
    }

    return Object.freeze({
      status: 'displayed',
      deliveredIntentIds: Object.freeze(deliveredIntentIds),
    });
  }

  #ownsBoard(sessionId: SessionId): Promise<boolean> {
    return this.#repository
      .getActiveSessionId()
      .then((active) => active === sessionId);
  }

  #superseded(): PresentationDispatchResult {
    return Object.freeze({ status: 'superseded', deliveredIntentIds: [] });
  }

  async #deliver(
    intent: PresentationIntent,
  ): Promise<DeliveryOutcome | undefined> {
    let outcome: DeliveryOutcome | undefined;
    try {
      const handle = this.#queue.enqueue({
        id: intent.id,
        layout: this.#render(intent),
        delivery: { kind: 'essential' },
      });
      outcome = await this.#waitForOutcome(handle);
    } catch {
      outcome = undefined;
    }
    return outcome;
  }

  #render(intent: PresentationIntent): FlagshipLayout {
    switch (intent.payload.kind) {
      case 'title':
        return renderTitlePresentation(
          intent.payload.presentation,
          this.#shell,
        );
      case 'roll-scaffold':
        return renderOpposedRollScaffold(intent.payload.presentation);
      case 'roll-result':
        return renderOpposedRollResult(intent.payload.presentation);
      case 'combat-notice':
        return renderCombatNotice(intent.payload.presentation, this.#shell);
      case 'enemy-splash':
        return renderEnemySplash(
          intent.payload.presentation.enemyId,
          this.#shell,
        );
      case 'hero-splash':
        return renderHeroSplash(
          intent.payload.presentation.heroClass,
          this.#shell,
        );
      case 'victory-door':
        return renderVictoryDoorSplash(this.#shell);
      case 'game-view':
        return renderGameView(intent.payload.view, this.#shell);
    }
  }

  async #waitForOutcome(
    handle: DeliveryHandle,
  ): Promise<DeliveryOutcome | undefined> {
    const settled = await Promise.race([
      handle.result.then((outcome) => ({ kind: 'outcome' as const, outcome })),
      this.#queue.whenQuiescent().then(() => ({ kind: 'quiescent' as const })),
    ]);
    if (settled.kind === 'outcome') return settled.outcome;
    if (this.#queue.blockedFrameId !== undefined) return undefined;
    return handle.result;
  }
}
