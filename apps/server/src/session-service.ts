import {
  CommandSessionResponseSchema,
  CreateSessionResponseSchema,
  PROTOCOL_VERSION,
  SessionIdSchema,
  ViewVersionSchema,
  type CommandSessionRequest,
  type ControllerView,
  type CreateSessionResponse,
  type GetSessionResponse,
  type SessionId,
} from '@vestaquest/contracts';
import {
  applyCommand,
  createRun,
  deriveTitlePresentation,
  deriveView,
} from '@vestaquest/game';
import {
  SessionSupersededError,
  type SessionRepository,
} from './repository.js';
import type {
  CommandDecision,
  CommandReceipt,
  OriginalCommandOutcome,
  PresentationIntent,
  SeedSource,
  SessionClock,
  SessionIdFactory,
  StoredSession,
  SubmitCommandResult,
} from './types.js';

export type SessionServiceDependencies = Readonly<{
  repository: SessionRepository;
  clock: SessionClock;
  ids: SessionIdFactory;
  seeds: SeedSource;
  expiration?: Partial<SessionExpirationPolicy>;
}>;

export type SessionExpirationPolicy = Readonly<{
  unfinishedIdleMs: number;
  completedMonths: number;
}>;

export const DEFAULT_SESSION_EXPIRATION: SessionExpirationPolicy =
  Object.freeze({
    unfinishedIdleMs: 7 * 24 * 60 * 60 * 1_000,
    completedMonths: 6,
  });

export class SessionNotFoundError extends Error {
  public constructor(sessionId: string) {
    super(`Session ${sessionId} was not found.`);
    this.name = 'SessionNotFoundError';
  }
}

export class SessionExpiredError extends Error {
  public constructor(sessionId: string) {
    super(`Session ${sessionId} has expired.`);
    this.name = 'SessionExpiredError';
  }
}

export class SessionService {
  readonly #repository: SessionRepository;
  readonly #clock: SessionClock;
  readonly #ids: SessionIdFactory;
  readonly #seeds: SeedSource;
  readonly #expiration: SessionExpirationPolicy;

  public constructor(dependencies: SessionServiceDependencies) {
    this.#repository = dependencies.repository;
    this.#clock = dependencies.clock;
    this.#ids = dependencies.ids;
    this.#seeds = dependencies.seeds;
    this.#expiration = expirationPolicy(dependencies.expiration);
  }

  public async createSession(): Promise<CreateSessionResponse> {
    const sessionId = SessionIdSchema.parse(this.#ids.nextSessionId());
    const state = createRun(
      this.#seeds.nextSeed(),
      await this.#repository.getLostSoulMemory(),
    );
    const now = this.#clock.now();
    const session: StoredSession = Object.freeze({
      sessionId,
      state,
      displayStatus: 'locked',
      nextPresentationSequence: 2,
      createdAtMs: now,
      updatedAtMs: now,
      lastChoiceAtMs: now,
    });
    const view = deriveView(state);
    const intents: readonly PresentationIntent[] = Object.freeze([
      this.#intent(sessionId, 0, 0, false, {
        kind: 'title',
        presentation: deriveTitlePresentation(),
      }),
      this.#intent(sessionId, 0, 1, true, { kind: 'game-view', view }),
    ]);
    await this.#repository.create(session, intents);
    return CreateSessionResponseSchema.parse({
      protocolVersion: PROTOCOL_VERSION,
      sessionId,
      view: this.#controllerView(session),
    });
  }

  public async getSession(sessionId: SessionId): Promise<GetSessionResponse> {
    const now = this.#clock.now();
    const session = await this.#requiredActiveSession(sessionId, now);
    return {
      protocolVersion: PROTOCOL_VERSION,
      sessionId,
      view: this.#controllerView(session),
    };
  }

  public async submitCommand(
    request: CommandSessionRequest,
  ): Promise<SubmitCommandResult> {
    const now = this.#clock.now();
    await this.#requiredActiveSession(request.sessionId, now);
    const fingerprint = fingerprintRequest(request);
    const result = await this.#repository.executeCommand(
      request.sessionId,
      request.idempotencyKey,
      fingerprint,
      (current) => {
        this.#assertActive(current, now);
        return this.#decideCommand(current, request, fingerprint, now);
      },
    );
    if (!result) throw new SessionNotFoundError(request.sessionId);

    if (result.kind === 'idempotency-conflict') {
      return Object.freeze({
        kind: 'idempotency-conflict',
        originalReceipt: result.receipt,
        view: this.#controllerView(result.session),
      });
    }

    const outcome =
      result.kind === 'replayed' ? 'duplicate' : result.receipt.originalOutcome;
    return Object.freeze({
      kind: 'response',
      receipt: result.receipt,
      response: CommandSessionResponseSchema.parse({
        protocolVersion: PROTOCOL_VERSION,
        sessionId: request.sessionId,
        outcome,
        view: this.#controllerView(result.session),
      }),
    });
  }

  public async refreshDisplay(sessionId: SessionId): Promise<void> {
    const now = this.#clock.now();
    await this.#requiredActiveSession(sessionId, now);
    const refreshed = await this.#repository.refreshDisplay(
      sessionId,
      now,
      (current) => {
        this.#assertActive(current, now);
        return this.#intent(
          sessionId,
          current.state.revision,
          current.nextPresentationSequence,
          true,
          { kind: 'game-view', view: deriveView(current.state) },
        );
      },
    );
    if (!refreshed) throw new SessionNotFoundError(sessionId);
  }

  public async acknowledgeDisplayed(
    sessionId: SessionId,
    viewVersion: number,
  ): Promise<GetSessionResponse> {
    const session = await this.#repository.acknowledgeDisplayed(
      sessionId,
      viewVersion,
      this.#clock.now(),
    );
    if (!session) throw new SessionNotFoundError(sessionId);
    return {
      protocolVersion: PROTOCOL_VERSION,
      sessionId,
      view: this.#controllerView(session),
    };
  }

  public async markDisplayBlocked(
    sessionId: SessionId,
    viewVersion: number,
  ): Promise<GetSessionResponse> {
    const session = await this.#repository.markDisplayBlocked(
      sessionId,
      viewVersion,
      this.#clock.now(),
    );
    if (!session) throw new SessionNotFoundError(sessionId);
    return {
      protocolVersion: PROTOCOL_VERSION,
      sessionId,
      view: this.#controllerView(session),
    };
  }

  #decideCommand(
    current: StoredSession,
    request: CommandSessionRequest,
    requestFingerprint: string,
    now: number,
  ): CommandDecision {
    const view = deriveView(current.state);
    let outcome: OriginalCommandOutcome;
    let transition: CommandDecision['transition'];

    if (request.expectedViewVersion !== current.state.revision) {
      outcome = 'stale-view';
    } else if (current.displayStatus !== 'ready') {
      outcome = 'blocked';
    } else {
      const choice = view.choices.find(
        (candidate) => candidate.number === request.command.choice,
      );
      if (!choice) {
        outcome = 'illegal-choice';
      } else {
        const applied = applyCommand(current.state, {
          type: 'choose',
          commandId: request.idempotencyKey,
          viewId: view.id,
          choiceId: choice.id,
        });
        if (applied.status !== 'accepted') {
          throw new Error(
            `Legal session command was rejected: ${applied.reason}.`,
          );
        }
        outcome = 'accepted';
        const nextSequence = current.nextPresentationSequence;
        const transientIntents: PresentationIntent[] = [];
        let transientSequence = nextSequence;
        for (const presentation of applied.presentations) {
          if (presentation.kind === 'combat-notice') {
            transientIntents.push(
              this.#intent(
                current.sessionId,
                applied.state.revision,
                transientSequence,
                false,
                { kind: 'combat-notice', presentation },
              ),
            );
            transientSequence += 1;
            continue;
          }
          if (presentation.kind === 'enemy-splash') {
            transientIntents.push(
              this.#intent(
                current.sessionId,
                applied.state.revision,
                transientSequence,
                false,
                { kind: 'enemy-splash', presentation },
              ),
            );
            transientSequence += 1;
            continue;
          }
          if (presentation.kind === 'hero-splash') {
            transientIntents.push(
              this.#intent(
                current.sessionId,
                applied.state.revision,
                transientSequence,
                false,
                { kind: 'hero-splash', presentation },
              ),
            );
            transientSequence += 1;
            continue;
          }
          if (presentation.kind === 'victory-door') {
            transientIntents.push(
              this.#intent(
                current.sessionId,
                applied.state.revision,
                transientSequence,
                false,
                { kind: 'victory-door', presentation },
              ),
            );
            transientSequence += 1;
            continue;
          }
          transientIntents.push(
            this.#intent(
              current.sessionId,
              applied.state.revision,
              transientSequence,
              false,
              { kind: 'roll-scaffold', presentation },
            ),
            this.#intent(
              current.sessionId,
              applied.state.revision,
              transientSequence + 1,
              false,
              { kind: 'roll-result', presentation },
            ),
          );
          transientSequence += 2;
        }
        const stableSequence = nextSequence + transientIntents.length;
        const nextSession: StoredSession = Object.freeze({
          ...current,
          state: applied.state,
          displayStatus: 'locked',
          nextPresentationSequence: stableSequence + 1,
          updatedAtMs: now,
          lastChoiceAtMs: now,
          ...(applied.state.phase.kind === 'death' ||
          applied.state.phase.kind === 'victory'
            ? { completedAtMs: now }
            : {}),
        });
        transition = Object.freeze({
          session: nextSession,
          presentationIntents: Object.freeze([
            ...transientIntents,
            this.#intent(
              current.sessionId,
              applied.state.revision,
              stableSequence,
              true,
              { kind: 'game-view', view: applied.view },
            ),
          ]),
          ...(applied.state.phase.kind === 'death'
            ? {
                lostSoulMemory: Object.freeze({
                  heroClass: applied.state.phase.heroClass,
                  cause: applied.state.phase.cause,
                }),
              }
            : {}),
        });
      }
    }

    const receipt: CommandReceipt = Object.freeze({
      id: this.#ids.nextReceiptId(),
      sessionId: current.sessionId,
      idempotencyKey: request.idempotencyKey,
      requestFingerprint,
      originalOutcome: outcome,
      resultingViewVersion:
        transition?.session.state.revision ?? current.state.revision,
      acceptedAtMs: now,
    });
    return Object.freeze({ receipt, ...(transition ? { transition } : {}) });
  }

  #controllerView(session: StoredSession): ControllerView {
    const gameView = deriveView(session.state);
    const display =
      session.displayStatus === 'ready'
        ? {
            status: 'ready' as const,
            legalChoices: gameView.choices.map((choice) => choice.number),
          }
        : { status: session.displayStatus, legalChoices: [] };
    return Object.freeze({
      version: ViewVersionSchema.parse(session.state.revision),
      kind: gameView.kind,
      display,
    });
  }

  #intent(
    sessionId: SessionId,
    viewVersion: number,
    sequence: number,
    isStable: boolean,
    payload: PresentationIntent['payload'],
  ): PresentationIntent {
    return Object.freeze({
      id: this.#ids.nextPresentationId(),
      sessionId,
      viewVersion,
      sequence,
      isStable,
      status: 'pending',
      payload: Object.freeze(payload),
    });
  }

  async #requiredSession(sessionId: SessionId): Promise<StoredSession> {
    const session = await this.#repository.get(sessionId);
    if (!session) throw new SessionNotFoundError(sessionId);
    return session;
  }

  async #requiredActiveSession(
    sessionId: SessionId,
    now: number,
  ): Promise<StoredSession> {
    const session = await this.#requiredSession(sessionId);
    if ((await this.#repository.getActiveSessionId()) !== sessionId)
      throw new SessionSupersededError(sessionId);
    this.#assertActive(session, now);
    return session;
  }

  #assertActive(session: StoredSession, now: number): void {
    const terminal =
      session.state.phase.kind === 'victory' ||
      session.state.phase.kind === 'death';
    const deadline = terminal
      ? addUtcMonths(
          session.completedAtMs ?? session.updatedAtMs,
          this.#expiration.completedMonths,
        )
      : (session.lastChoiceAtMs ?? session.createdAtMs) +
        this.#expiration.unfinishedIdleMs;
    if (now >= deadline) {
      throw new SessionExpiredError(session.sessionId);
    }
  }
}

/** Calendar-month expiry in UTC, clamping month-end dates rather than overflowing. */
export function addUtcMonths(timestamp: number, months: number): number {
  const date = new Date(timestamp);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime();
}

function expirationPolicy(
  candidate: Partial<SessionExpirationPolicy> | undefined,
): SessionExpirationPolicy {
  const policy = Object.freeze({
    ...DEFAULT_SESSION_EXPIRATION,
    ...candidate,
  });
  for (const [name, value] of Object.entries(policy)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive integer.`);
    }
  }
  return policy;
}

function fingerprintRequest(request: CommandSessionRequest): string {
  return JSON.stringify({
    expectedViewVersion: request.expectedViewVersion,
    type: request.command.type,
    choice: request.command.choice,
  });
}
