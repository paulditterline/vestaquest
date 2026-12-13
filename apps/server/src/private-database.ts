import { chmod, link, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

export type PrivateDatabaseSummary = Readonly<{
  schemaVersion: number;
  sessions: number;
  pendingFrames: number;
}>;

/** Read-only inspection; never migrates a backup or creates a missing source. */
export function inspectPrivateDatabase(path: string): PrivateDatabaseSummary {
  const database = new DatabaseSync(path, {
    readOnly: true,
    allowExtension: false,
  });
  try {
    const integrity = database.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok')
      throw new Error('Database integrity check failed.');
    if (database.prepare('PRAGMA foreign_key_check').all().length > 0)
      throw new Error('Database foreign key check failed.');
    const version = Number(
      database
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get()?.version,
    );
    if (!Number.isSafeInteger(version) || version < 1 || version > 4)
      throw new Error('Unsupported private database schema.');
    return {
      schemaVersion: version,
      sessions: Number(
        database.prepare('SELECT COUNT(*) AS count FROM sessions').get()?.count,
      ),
      pendingFrames: Number(
        database
          .prepare(
            "SELECT COUNT(*) AS count FROM presentation_intents WHERE status = 'pending'",
          )
          .get()?.count,
      ),
    };
  } finally {
    database.close();
  }
}

/** Consistent SQLite snapshot with private permissions and no destination overwrite. */
export async function backupPrivateDatabase(
  sourcePath: string,
  destinationPath: string,
): Promise<PrivateDatabaseSummary> {
  inspectPrivateDatabase(sourcePath);
  const destination = resolve(destinationPath);
  const directory = await mkdtemp(
    join(dirname(destination), '.vestaquest-backup-'),
  );
  const temporary = join(directory, 'snapshot.sqlite');
  try {
    const source = new DatabaseSync(sourcePath, {
      readOnly: true,
      allowExtension: false,
    });
    try {
      await backup(source, temporary);
    } finally {
      source.close();
    }
    await chmod(temporary, 0o600);
    const summary = inspectPrivateDatabase(temporary);
    // Atomic creation fails if a destination already exists, including symlinks.
    await link(temporary, destination);
    return summary;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
