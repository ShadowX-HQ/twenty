import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const separatorIndex = process.argv.indexOf('--');

if (separatorIndex === -1 || separatorIndex === process.argv.length - 1) {
  console.error(
    'Usage: node scripts/run-with-env.mjs KEY=VALUE [...] -- <command> [args...]',
  );
  process.exit(1);
}

const env = { ...process.env };

for (const assignment of process.argv.slice(2, separatorIndex)) {
  const equalsIndex = assignment.indexOf('=');

  if (equalsIndex <= 0) {
    console.error(`Invalid environment assignment: ${assignment}`);
    process.exit(1);
  }

  env[assignment.slice(0, equalsIndex)] = assignment.slice(equalsIndex + 1);
}

const [command, ...args] = process.argv.slice(separatorIndex + 1);
const isWindows = process.platform === 'win32';
const pathEntries = [
  path.resolve(process.cwd(), 'node_modules', '.bin'),
  path.resolve(import.meta.dirname, '..', 'node_modules', '.bin'),
];

env.PATH = [...pathEntries, env.PATH ?? env.Path ?? '']
  .filter(Boolean)
  .join(path.delimiter);

if (isWindows) {
  const candidateBin = pathEntries
    .map((dir) => path.join(dir, `${command}.cmd`))
    .find((filePath) => fs.existsSync(filePath));
  const resolvedCommand = candidateBin ?? command;
  const needsShell = /\.(cmd|bat)$/i.test(resolvedCommand);
  const quoteArg = (arg) =>
    /[\s"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;

  const result = spawnSync(
    needsShell ? quoteArg(resolvedCommand) : resolvedCommand,
    needsShell ? args.map(quoteArg) : args,
    {
      env,
      stdio: 'inherit',
      shell: needsShell,
    },
  );

  process.exit(result.status ?? 1);
}

const result = spawnSync(command, args, {
  env,
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
