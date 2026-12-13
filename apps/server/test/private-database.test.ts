import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  backupPrivateDatabase,
  inspectPrivateDatabase,
} from '../src/private-database.js';
import { SessionService, SqliteSessionRepository } from '../src/index.js';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function paths() {
  const directory = await mkdtemp(join(tmpdir(), 'vestaquest-backup-test-'));
  directories.push(directory);
  return {
    source: join(directory, 'source.sqlite'),
    copy: join(directory, 'backup.sqlite'),
  };
}

it('backs up pending state and ownership consistently without changing the source, then restores it', async () => {
  const { source, copy } = await paths();
  const repository = new SqliteSessionRepository(source);
  let id = 0;
  const service = new SessionService({
    repository,
    clock: { now: () => 1_000 },
    ids: {
      nextSessionId: () => `backup-session-${++id}`,
      nextReceiptId: () => `backup-receipt-${++id}`,
      nextPresentationId: () => `backup-frame-${++id}`,
    },
    seeds: { nextSeed: () => 10 },
  });
  const old = await service.createSession();
  const current = await service.createSession();
  const state = await repository.get(current.sessionId);
  const intents = await repository.listPresentationIntents(current.sessionId);
  const bytes = await readFile(source);
  try {
    expect(await backupPrivateDatabase(source, copy)).toEqual({
      schemaVersion: 4,
      sessions: 2,
      pendingFrames: 4,
    });
    expect(await readFile(source)).toEqual(bytes);
    expect((await stat(copy)).mode & 0o777).toBe(0o600);
    const restored = new SqliteSessionRepository(copy);
    try {
      expect(await restored.getActiveSessionId()).toBe(current.sessionId);
      expect(await restored.get(current.sessionId)).toEqual(state);
      expect(await restored.listPresentationIntents(current.sessionId)).toEqual(
        intents,
      );
      expect(await restored.get(old.sessionId)).toBeDefined();
    } finally {
      await restored.close();
    }
    const originalBackup = await readFile(copy);
    await expect(backupPrivateDatabase(source, copy)).rejects.toMatchObject({
      code: 'EEXIST',
    });
    expect(await readFile(copy)).toEqual(originalBackup);
  } finally {
    await repository.close();
  }
});

it('does not create a missing source or overwrite an unrelated file', async () => {
  const { source, copy } = await paths();
  expect(() => inspectPrivateDatabase(source)).toThrow();
  await expect(stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
  const repository = new SqliteSessionRepository(source);
  await repository.close();
  await writeFile(copy, 'keep this file');
  await expect(backupPrivateDatabase(source, copy)).rejects.toMatchObject({
    code: 'EEXIST',
  });
  expect(await readFile(copy, 'utf8')).toBe('keep this file');
});

it('rejects invalid source files before publishing a backup', async () => {
  const { source, copy } = await paths();
  await writeFile(source, 'not a sqlite database');
  await expect(backupPrivateDatabase(source, copy)).rejects.toThrow();
  await expect(stat(copy)).rejects.toMatchObject({ code: 'ENOENT' });
});
