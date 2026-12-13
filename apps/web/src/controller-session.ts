import { SessionIdSchema, type SessionId } from '@vestaquest/contracts';

const controllerSessionQueryKey = 'session';

export type ControllerSessionResolution =
  | Readonly<{ status: 'none' }>
  | Readonly<{ status: 'invalid-request' }>
  | Readonly<{ status: 'resume'; sessionId: SessionId }>;

export function resolveControllerSession(
  search: string,
  storedSessionId: string | null,
): ControllerSessionResolution {
  const query = new URLSearchParams(search);
  if (query.has(controllerSessionQueryKey)) {
    const requested = SessionIdSchema.safeParse(
      query.get(controllerSessionQueryKey),
    );
    return requested.success
      ? { status: 'resume', sessionId: requested.data }
      : { status: 'invalid-request' };
  }

  const stored = SessionIdSchema.safeParse(storedSessionId);
  return stored.success
    ? { status: 'resume', sessionId: stored.data }
    : { status: 'none' };
}

export function urlForConfirmedSession(
  href: string,
  sessionId: SessionId,
  stored = true,
): string | undefined {
  const url = new URL(href);
  if (stored) url.searchParams.delete(controllerSessionQueryKey);
  else url.searchParams.set(controllerSessionQueryKey, sessionId);
  return url.href === href ? undefined : url.href;
}
