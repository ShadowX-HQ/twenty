import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SERVER_DIR = path.join(REPO_ROOT, 'packages', 'twenty-server');
const FRONT_DIR = path.join(REPO_ROOT, 'packages', 'twenty-front');
const NX_BIN = path.join(
  REPO_ROOT,
  'node_modules',
  'nx',
  'dist',
  'bin',
  'nx.js',
);
const COPY_SDK_ASSETS_SCRIPT = path.join(
  SERVER_DIR,
  'scripts',
  'copy-sdk-client-assets.mjs',
);
const SERVER_COMMAND_JS = path.join(
  SERVER_DIR,
  'dist',
  'command',
  'command.js',
);
const UPGRADE_COMMANDS_DIR = path.join(
  SERVER_DIR,
  'src',
  'database',
  'commands',
  'upgrade-version-command',
);

const readEnvFile = (filePath) => {
  if (!fs.existsSync(filePath)) {
    return {};
  }

  const env = {};

  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith('#')) {
      continue;
    }

    const equalsIndex = line.indexOf('=');

    if (equalsIndex <= 0) {
      continue;
    }

    const key = line.slice(0, equalsIndex).trim();
    const value = line
      .slice(equalsIndex + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');

    env[key] = value;
  }

  return env;
};

const ensureEnvFile = (dir, label) => {
  const envPath = path.join(dir, '.env');
  const examplePath = path.join(dir, '.env.example');

  if (!fs.existsSync(envPath) && fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, envPath);
    console.log(`[start-dev] Created ${label}/.env from .env.example`);
  }
};

const parseUrlHostPort = (rawUrl, defaultHost, defaultPort) => {
  if (!rawUrl) {
    return { host: defaultHost, port: defaultPort };
  }

  try {
    const parsed = new URL(rawUrl);

    return {
      host: parsed.hostname || defaultHost,
      port: parsed.port ? Number(parsed.port) : defaultPort,
    };
  } catch {
    return { host: defaultHost, port: defaultPort };
  }
};

const checkTcp = (host, port, timeoutMs = 2000) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });

const compareCursor = (left, right) => {
  if (!right) {
    return 1;
  }
  if (left.major !== right.major) {
    return left.major - right.major;
  }
  if (left.minor !== right.minor) {
    return left.minor - right.minor;
  }
  if (left.timestamp === right.timestamp) {
    return 0;
  }
  return left.timestamp > right.timestamp ? 1 : -1;
};

const readRepoUpgradeCommands = () => {
  const instanceCommands = [];
  const workspaceCommands = [];

  if (!fs.existsSync(UPGRADE_COMMANDS_DIR)) {
    return { instanceCommands, workspaceCommands };
  }

  for (const dirEntry of fs.readdirSync(UPGRADE_COMMANDS_DIR, {
    withFileTypes: true,
  })) {
    if (!dirEntry.isDirectory() || !/^\d+-\d+$/.test(dirEntry.name)) {
      continue;
    }

    const versionDir = path.join(UPGRADE_COMMANDS_DIR, dirEntry.name);

    for (const fileName of fs.readdirSync(versionDir)) {
      const instanceMatch = fileName.match(
        /^(\d+)-(\d+)-instance-command-(fast|slow)-(\d+)-/,
      );

      if (instanceMatch) {
        instanceCommands.push({
          major: Number(instanceMatch[1]),
          minor: Number(instanceMatch[2]),
          kind: instanceMatch[3],
          timestamp: BigInt(instanceMatch[4]),
          fileName,
        });
        continue;
      }

      const workspaceMatch = fileName.match(
        /^(\d+)-(\d+)-workspace-command-(\d+)-/,
      );

      if (workspaceMatch) {
        workspaceCommands.push({
          major: Number(workspaceMatch[1]),
          minor: Number(workspaceMatch[2]),
          timestamp: BigInt(workspaceMatch[3]),
          fileName,
        });
      }
    }
  }

  return { instanceCommands, workspaceCommands };
};

const parseMigrationCursor = (name) => {
  const match = name.match(/^(\d+)\.(\d+)\.\d+_.*_(\d+)$/);

  if (!match) {
    return null;
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    timestamp: BigInt(match[3]),
  };
};

const runChecked = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

const syncDevDatabaseIfNeeded = async (serverEnv) => {
  if (process.env.SKIP_DB_UPGRADE === '1') {
    console.log('[start-dev] SKIP_DB_UPGRADE=1 — skipping DB upgrade check');
    return;
  }

  const pgUrl =
    process.env.PG_DATABASE_URL ||
    serverEnv.PG_DATABASE_URL ||
    'postgres://postgres:postgres@127.0.0.1:5432/default';
  const { Client } = require('pg');
  const client = new Client({ connectionString: pgUrl });

  let pendingInstance = [];
  let pendingWorkspaceIds = [];
  let pendingSlowInstance = false;

  try {
    await client.connect();

    const workspaceTableCheck = await client.query(
      "SELECT to_regclass('core.workspace') AS reg",
    );

    if (!workspaceTableCheck.rows[0]?.reg) {
      console.error(
        '[start-dev] Database is empty (missing core.workspace). Initialize it with:\n' +
          '  npx nx run twenty-server:database:init',
      );
      process.exit(1);
    }

    const migrationTableCheck = await client.query(
      'SELECT to_regclass(\'core."upgradeMigration"\') AS reg',
    );

    if (!migrationTableCheck.rows[0]?.reg) {
      console.error(
        '[start-dev] Database is missing core."upgradeMigration". Initialize it with:\n' +
          '  npx nx run twenty-server:database:reset',
      );
      process.exit(1);
    }

    const { instanceCommands, workspaceCommands } = readRepoUpgradeCommands();
    const completedResult = await client.query(
      'SELECT name, "workspaceId" FROM core."upgradeMigration" WHERE status = \'completed\'',
    );
    const activeWorkspacesResult = await client.query(
      'SELECT id FROM core.workspace WHERE "activationStatus" = \'ACTIVE\'',
    );

    let instanceCursor = null;
    const workspaceCursors = new Map();

    for (const row of completedResult.rows) {
      const cursor = parseMigrationCursor(row.name);

      if (!cursor) {
        continue;
      }

      if (row.workspaceId === null) {
        if (compareCursor(cursor, instanceCursor) > 0) {
          instanceCursor = cursor;
        }
      } else {
        const current = workspaceCursors.get(row.workspaceId);

        if (compareCursor(cursor, current) > 0) {
          workspaceCursors.set(row.workspaceId, cursor);
        }
      }
    }

    pendingInstance = instanceCommands.filter(
      (command) => compareCursor(command, instanceCursor) > 0,
    );
    pendingSlowInstance = pendingInstance.some(
      (command) => command.kind === 'slow',
    );

    for (const { id } of activeWorkspacesResult.rows) {
      const cursor = workspaceCursors.get(id);
      const hasPending = workspaceCommands.some(
        (command) => compareCursor(command, cursor) > 0,
      );

      if (hasPending) {
        pendingWorkspaceIds.push(id);
      }
    }
  } finally {
    await client.end().catch(() => undefined);
  }

  if (pendingInstance.length === 0 && pendingWorkspaceIds.length === 0) {
    console.log('[start-dev] Database schema and workspaces are up to date.');
    return;
  }

  console.log(
    `[start-dev] Pending upgrades detected (${pendingInstance.length} instance command(s), ${pendingWorkspaceIds.length} workspace(s)). Applying before start...`,
  );

  runChecked(process.execPath, [NX_BIN, 'build', 'twenty-server'], {
    cwd: REPO_ROOT,
  });
  runChecked(process.execPath, [COPY_SDK_ASSETS_SCRIPT], { cwd: SERVER_DIR });

  if (pendingInstance.length > 0) {
    const args = [SERVER_COMMAND_JS, 'run-instance-commands', '--force'];

    if (pendingSlowInstance) {
      args.push('--include-slow');
    }

    runChecked(process.execPath, args, { cwd: SERVER_DIR });
  }

  if (pendingWorkspaceIds.length > 0) {
    runChecked(process.execPath, [SERVER_COMMAND_JS, 'upgrade'], {
      cwd: SERVER_DIR,
    });
  }

  console.log('[start-dev] Database upgrades completed.');
};

const killProcessTree = (child) => {
  if (!child || child.exitCode !== null || child.killed) {
    return;
  }

  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
      stdio: 'ignore',
    });
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already exited.
    }
  }
};

const spawnNx = (args) =>
  spawn(process.execPath, [NX_BIN, ...args], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV ?? 'development',
    },
  });

const waitForHealthz = async (url, isAborted, timeoutMs = 180_000) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (isAborted()) {
      return false;
    }

    try {
      const response = await fetch(url);

      if (response.ok) {
        return true;
      }
    } catch {
      // Server still starting.
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`Timed out waiting for ${url}`);
};

const main = async () => {
  ensureEnvFile(SERVER_DIR, 'packages/twenty-server');
  ensureEnvFile(FRONT_DIR, 'packages/twenty-front');

  const serverEnv = readEnvFile(path.join(SERVER_DIR, '.env'));
  const pgTarget = parseUrlHostPort(
    process.env.PG_DATABASE_URL || serverEnv.PG_DATABASE_URL,
    '127.0.0.1',
    5432,
  );
  const redisTarget = parseUrlHostPort(
    process.env.REDIS_URL || serverEnv.REDIS_URL,
    '127.0.0.1',
    6379,
  );

  const [pgReady, redisReady] = await Promise.all([
    checkTcp(pgTarget.host, pgTarget.port),
    checkTcp(redisTarget.host, redisTarget.port),
  ]);

  if (!pgReady || !redisReady) {
    const missing = [
      !pgReady ? `PostgreSQL (${pgTarget.host}:${pgTarget.port})` : null,
      !redisReady ? `Redis (${redisTarget.host}:${redisTarget.port})` : null,
    ]
      .filter(Boolean)
      .join(' and ');

    console.error(
      `[start-dev] Cannot reach ${missing}. Start your local Postgres/Redis services (e.g. Docker Compose) and retry.`,
    );
    process.exit(1);
  }

  const serverPort = Number(
    process.env.NODE_PORT || serverEnv.NODE_PORT || 3000,
  );
  const frontEnv = readEnvFile(path.join(FRONT_DIR, '.env'));
  const frontPort = Number(
    process.env.REACT_APP_PORT || frontEnv.REACT_APP_PORT || 3001,
  );

  const [serverBusyV4, serverBusyV6, frontBusyV4, frontBusyV6] =
    await Promise.all([
      checkTcp('127.0.0.1', serverPort, 500),
      checkTcp('::1', serverPort, 500),
      checkTcp('127.0.0.1', frontPort, 500),
      checkTcp('::1', frontPort, 500),
    ]);

  const busyPorts = [
    serverBusyV4 || serverBusyV6 ? serverPort : null,
    frontBusyV4 || frontBusyV6 ? frontPort : null,
  ].filter(Boolean);

  if (busyPorts.length > 0) {
    console.error(
      `[start-dev] Port(s) ${busyPorts.join(', ')} already in use. Stop the existing dev server before running yarn start.`,
    );
    process.exit(1);
  }

  await syncDevDatabaseIfNeeded(serverEnv);

  const healthUrl = `http://127.0.0.1:${serverPort}/healthz`;
  let shuttingDown = false;
  let appProcess;
  let workerProcess;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    killProcessTree(workerProcess);
    killProcessTree(appProcess);
    process.exit(exitCode);
  };

  process.once('SIGINT', () => shutdown(130));
  process.once('SIGTERM', () => shutdown(143));

  appProcess = spawnNx([
    'run-many',
    '-t',
    'start',
    '-p',
    'twenty-server',
    'twenty-front',
  ]);
  appProcess.once('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 1);
    }
  });

  const healthy = await waitForHealthz(
    healthUrl,
    () => shuttingDown || appProcess.exitCode !== null,
  );

  if (!healthy || shuttingDown) {
    return;
  }

  console.log(`[start-dev] Server healthy at ${healthUrl}. Starting worker...`);
  workerProcess = spawnNx([
    'run',
    'twenty-server:worker',
    '--excludeTaskDependencies',
  ]);
  workerProcess.once('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 1);
    }
  });
};

main().catch((error) => {
  console.error('[start-dev]', error);
  process.exit(1);
});
