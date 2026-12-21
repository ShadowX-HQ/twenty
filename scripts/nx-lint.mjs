import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const OXLINT_BIN = path.join(
  REPO_ROOT,
  'node_modules',
  'oxlint',
  'bin',
  'oxlint',
);
const OXFMT_BIN = path.join(REPO_ROOT, 'node_modules', 'oxfmt', 'bin', 'oxfmt');
const FILE_BATCH_SIZE = 50;

const parseArgs = (argv) => {
  const options = {
    mode: 'full',
    fix: false,
    typeAware: false,
    config: '.oxlintrc.json',
    pattern: '\\.(ts|tsx|js|jsx)$',
    diffBase: 'main',
    targets: [],
    fixHint: '',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--diff') {
      options.mode = 'diff';
    } else if (arg === '--fix') {
      options.fix = true;
    } else if (arg === '--type-aware') {
      options.typeAware = true;
    } else if (arg === '--config') {
      options.config = argv[(index += 1)];
    } else if (arg === '--pattern') {
      options.pattern = argv[(index += 1)];
    } else if (arg === '--base') {
      options.diffBase = argv[(index += 1)];
    } else if (arg === '--fix-hint') {
      options.fixHint = argv[(index += 1)];
    } else if (arg === '--') {
      options.targets.push(...argv.slice(index + 1));
      break;
    } else {
      options.targets.push(arg);
    }
  }

  return options;
};

const runNodeTool = (binPath, args) => {
  const result = spawnSync(process.execPath, [binPath, ...args], {
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  return result.status ?? 1;
};

const runBatched = (binPath, baseArgs, files) => {
  for (let index = 0; index < files.length; index += FILE_BATCH_SIZE) {
    const batch = files.slice(index, index + FILE_BATCH_SIZE);
    const status = runNodeTool(binPath, [...baseArgs, ...batch]);

    if (status !== 0) {
      return status;
    }
  }

  return 0;
};

const collectDiffFiles = (diffBase, pattern, targets) => {
  const gitArgs = [
    'diff',
    '--name-only',
    '--relative',
    '--diff-filter=d',
    `${diffBase}...HEAD`,
    '--',
    ...targets,
  ];
  const result = spawnSync('git', gitArgs, { encoding: 'utf8' });

  if (result.status !== 0) {
    process.stderr.write(result.stderr || 'git diff failed\n');
    process.exit(result.status ?? 1);
  }

  const matcher = new RegExp(pattern);

  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line.length > 0 && matcher.test(line) && fs.existsSync(line),
    );
};

const options = parseArgs(process.argv.slice(2));
const targets =
  options.mode === 'diff'
    ? collectDiffFiles(options.diffBase, options.pattern, options.targets)
    : options.targets;

if (options.mode === 'diff' && targets.length === 0) {
  console.log('No changed files.');
  process.exit(0);
}

const oxlintArgs = [
  ...(options.typeAware ? ['--type-aware'] : []),
  ...(options.fix ? ['--fix'] : []),
  '-c',
  options.config,
];

const lintStatus = runBatched(OXLINT_BIN, oxlintArgs, targets);

if (lintStatus !== 0) {
  process.exit(lintStatus);
}

const oxfmtArgs = options.fix ? [] : ['--check'];
const fmtStatus = runBatched(OXFMT_BIN, oxfmtArgs, targets);

if (fmtStatus !== 0) {
  if (!options.fix && options.fixHint) {
    console.error(
      `ERROR: oxfmt formatting check failed! Fix with: ${options.fixHint}`,
    );
  }
  process.exit(fmtStatus);
}
