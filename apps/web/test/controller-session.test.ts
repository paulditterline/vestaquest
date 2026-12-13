import { SessionIdSchema } from '@vestaquest/contracts';
import { describe, expect, it } from 'vitest';
import {
  resolveControllerSession,
  urlForConfirmedSession,
} from '../src/controller-session.js';

describe('controller session routing', () => {
  it('gives a valid session link precedence over browser storage', () => {
    expect(
      resolveControllerSession(
        '?mode=play&session=session-requested',
        'session-stored',
      ),
    ).toEqual({ status: 'resume', sessionId: 'session-requested' });
  });

  it('falls back to a valid browser-stored session without a session link', () => {
    expect(resolveControllerSession('?mode=play', 'session-stored')).toEqual({
      status: 'resume',
      sessionId: 'session-stored',
    });
  });

  it('blocks an invalid explicit session instead of resuming another game', () => {
    expect(
      resolveControllerSession('?mode=play&session=', 'session-stored'),
    ).toEqual({ status: 'invalid-request' });
  });

  it('clears a session request after successful confirmation, including New Game', () => {
    const confirmed = SessionIdSchema.parse('session-requested');

    expect(
      urlForConfirmedSession(
        'http://127.0.0.1:5173/?mode=play&shell=black&session=session-requested',
        confirmed,
      ),
    ).toBe('http://127.0.0.1:5173/?mode=play&shell=black');
    expect(
      urlForConfirmedSession(
        'http://127.0.0.1:5173/?mode=play&session=session-other',
        confirmed,
      ),
    ).toBe('http://127.0.0.1:5173/?mode=play');
  });
});

it('keeps the confirmed session in the URL when browser storage is unavailable', () => {
  expect(
    urlForConfirmedSession(
      'http://127.0.0.1:5173/?mode=controller&session=old-session',
      SessionIdSchema.parse('new-session'),
      false,
    ),
  ).toBe('http://127.0.0.1:5173/?mode=controller&session=new-session');
});
