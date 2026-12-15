import {
  backupPrivateDatabase,
  inspectPrivateDatabase,
} from '../apps/server/src/private-database.js';

const [operation, source, destination, ...extra] = process.argv.slice(2);
try {
  if (
    !source ||
    extra.length ||
    (operation !== 'verify' && operation !== 'backup') ||
    (operation === 'backup' ? !destination : destination !== undefined)
  ) {
    throw new Error(
      'Usage: npm run database -- verify SOURCE | backup SOURCE NEW_DESTINATION',
    );
  }
  const summary =
    operation === 'backup'
      ? await backupPrivateDatabase(source, destination!)
      : inspectPrivateDatabase(source);
  process.stdout.write(
    `${operation === 'backup' ? 'Backup created and verified' : 'Database verified'}: schema ${summary.schemaVersion}, ${summary.sessions} sessions, ${summary.pendingFrames} pending frames.\n`,
  );
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Database operation failed'}\n`,
  );
  process.exitCode = 1;
}
