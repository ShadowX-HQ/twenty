import { spawn } from 'node:child_process';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

import { startEgressProxy } from './egress-proxy.mjs';
import { describeFailedReport, trimReport } from './report.mjs';
import { assertPublicTarget, TargetError } from './target-guard.mjs';

const PORT = Number(process.env.PORT ?? 8080);
const TOKEN = process.env.SITEONE_SERVICE_TOKEN?.trim() ?? '';
const BIN = process.env.SITEONE_CRAWLER_BIN ?? 'siteone-crawler';
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
const MAX_CONCURRENCY = Math.max(1, Number(process.env.MAX_CONCURRENCY ?? 2));
const MAX_QUEUE = Math.max(1, Number(process.env.MAX_QUEUE ?? 100));
const MAX_URLS_LIMIT = Math.max(10, Number(process.env.MAX_URLS_LIMIT ?? 2000));
const CRAWL_TIMEOUT_MS = Math.max(
  60_000,
  Number(process.env.CRAWL_TIMEOUT_MS ?? 20 * 60_000),
);
const RESULT_TTL_MS = Math.max(
  60_000,
  Number(process.env.RESULT_TTL_MS ?? 24 * 60 * 60_000),
);
const WORKERS = Math.max(1, Number(process.env.CRAWLER_WORKERS ?? 3));
const CRAWLER_MEMORY_LIMIT = process.env.CRAWLER_MEMORY_LIMIT?.trim() || '512M';
const MAX_REQUESTS_PER_SECOND = Math.max(
  1,
  Number(process.env.CRAWLER_MAX_REQS_PER_SEC ?? 5),
);
const ALLOW_PRIVATE_TARGETS = process.env.ALLOW_PRIVATE_TARGETS === 'true';
const ALLOW_UNAUTHENTICATED = process.env.ALLOW_UNAUTHENTICATED === 'true';
const MAX_BODY_BYTES = 16 * 1024;
const STDERR_TAIL_LENGTH = 2_000;

if (TOKEN === '' && !ALLOW_UNAUTHENTICATED) {
  console.error(
    'Set SITEONE_SERVICE_TOKEN, or ALLOW_UNAUTHENTICATED=true to run without one.',
  );
  process.exit(1);
}

const egressProxy = ALLOW_PRIVATE_TARGETS ? null : await startEgressProxy();
const crawls = new Map();
const queue = [];
let runningCount = 0;
let crawlerVersion = null;

const sendJson = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};

const sendError = (response, status, message) =>
  sendJson(response, status, { error: message });

const isAuthorized = (request) => {
  if (TOKEN === '') {
    return true;
  }

  const header = request.headers.authorization ?? '';
  const provided = Buffer.from(
    header.startsWith('Bearer ') ? header.slice(7).trim() : '',
  );
  const expected = Buffer.from(TOKEN);

  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
};

const readBody = (request) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    request.on('data', (chunk) => {
      size += chunk.length;

      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large.'));
        request.destroy();

        return;
      }

      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(
          chunks.length === 0
            ? {}
            : JSON.parse(Buffer.concat(chunks).toString('utf8')),
        );
      } catch {
        reject(new Error('Request body must be JSON.'));
      }
    });
    request.on('error', reject);
  });

const toPublicCrawl = (crawl) => ({
  id: crawl.id,
  status: crawl.status,
  url: crawl.url,
  maxUrls: crawl.maxUrls,
  createdAt: crawl.createdAt,
  startedAt: crawl.startedAt,
  finishedAt: crawl.finishedAt,
  error: crawl.error,
  queuePosition:
    crawl.status === 'queued' ? queue.indexOf(crawl.id) + 1 : undefined,
});

const reportPath = (id) => path.join(DATA_DIR, `${id}.report.json`);

const runCrawler = (crawl, workDir, rawReportPath) =>
  new Promise((resolve, reject) => {
    const args = [
      `--url=${crawl.url}`,
      '--output=json',
      `--output-json-file=${rawReportPath}`,
      '--output-html-report=',
      '--output-text-file=',
      `--max-visited-urls=${crawl.maxUrls}`,
      `--workers=${WORKERS}`,
      `--max-reqs-per-sec=${MAX_REQUESTS_PER_SECOND}`,
      '--timeout=10',
      `--device=${crawl.device}`,
      '--http-cache-dir=off',
      '--hide-progress-bar',
      '--no-color',
      `--memory-limit=${CRAWLER_MEMORY_LIMIT}`,
      ...(egressProxy ? [`--proxy=${egressProxy.address}`] : []),
    ];
    const child = spawn(BIN, args, {
      cwd: workDir,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderrTail = '';
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(
        new Error(
          `The crawl did not finish within ${Math.round(CRAWL_TIMEOUT_MS / 60_000)} minutes.`,
        ),
      );
    }, CRAWL_TIMEOUT_MS);

    crawl.kill = () => child.kill('SIGKILL');
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(
        -STDERR_TAIL_LENGTH,
      );
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);

      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `SiteOne Crawler exited with code ${code}. ${stderrTail.trim().split('\n').slice(-3).join(' ')}`.trim(),
          ),
        );
      }
    });
  });

const executeCrawl = async (crawl) => {
  const workDir = path.join(DATA_DIR, 'work', crawl.id);
  const rawReportPath = path.join(workDir, 'report.json');

  crawl.status = 'running';
  crawl.startedAt = new Date().toISOString();

  try {
    await mkdir(workDir, { recursive: true });
    await runCrawler(crawl, workDir, rawReportPath);

    if (crawl.status === 'cancelled') {
      return;
    }

    const report = trimReport(
      JSON.parse(await readFile(rawReportPath, 'utf8')),
    );

    crawlerVersion = report.crawler.version ?? crawlerVersion;
    await writeFile(reportPath(crawl.id), JSON.stringify(report));

    if (crawl.status === 'cancelled') {
      await rm(reportPath(crawl.id), { force: true });

      return;
    }

    crawl.status = 'completed';
    console.log(
      `Crawled ${crawl.url} (${report.stats.totalUrls} URLs) in ${Date.now() - Date.parse(crawl.startedAt)} ms`,
    );
  } catch (error) {
    if (crawl.status !== 'cancelled') {
      const reason = await readFile(rawReportPath, 'utf8')
        .then((raw) => describeFailedReport(JSON.parse(raw)))
        .catch(() => null);

      crawl.status = 'failed';
      crawl.error =
        reason ?? (error instanceof Error ? error.message : String(error));
      console.error(`Crawl of ${crawl.url} failed: ${crawl.error}`);
    }
  } finally {
    crawl.finishedAt = new Date().toISOString();
    crawl.kill = undefined;
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
};

const drainQueue = () => {
  while (runningCount < MAX_CONCURRENCY && queue.length > 0) {
    const crawl = crawls.get(queue.shift());

    if (!crawl || crawl.status !== 'queued') {
      continue;
    }

    runningCount += 1;
    void executeCrawl(crawl).finally(() => {
      runningCount -= 1;
      drainQueue();
    });
  }
};

const handleCreateCrawl = async (request, response) => {
  let body;

  try {
    body = await readBody(request);
  } catch (error) {
    return sendError(response, 400, error.message);
  }

  if (typeof body.url !== 'string' || body.url.trim() === '') {
    return sendError(response, 400, 'url is required.');
  }

  let target;

  try {
    target = await assertPublicTarget(body.url.trim(), {
      allowPrivateTargets: ALLOW_PRIVATE_TARGETS,
    });
  } catch (error) {
    return sendError(
      response,
      400,
      error instanceof TargetError ? error.message : 'Invalid url.',
    );
  }

  if (queue.length >= MAX_QUEUE) {
    return sendError(
      response,
      429,
      'The crawl queue is full. Try again later.',
    );
  }

  const requestedMaxUrls = Number(body.maxUrls);
  const crawl = {
    id: randomUUID(),
    status: 'queued',
    url: target.toString(),
    maxUrls: Number.isFinite(requestedMaxUrls)
      ? Math.min(Math.max(Math.round(requestedMaxUrls), 10), MAX_URLS_LIMIT)
      : 300,
    device: ['desktop', 'tablet', 'mobile'].includes(body.device)
      ? body.device
      : 'desktop',
    createdAt: new Date().toISOString(),
  };

  crawls.set(crawl.id, crawl);
  queue.push(crawl.id);
  drainQueue();

  return sendJson(response, 202, toPublicCrawl(crawl));
};

const handleGetReport = async (response, crawl) => {
  if (crawl.status !== 'completed') {
    return sendError(response, 409, `The crawl is ${crawl.status}.`);
  }

  try {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(await readFile(reportPath(crawl.id)));
  } catch {
    sendError(response, 410, 'The report has expired.');
  }
};

const handleDeleteCrawl = async (response, crawl) => {
  if (crawl.status === 'queued' || crawl.status === 'running') {
    crawl.status = 'cancelled';
    crawl.kill?.();
  }

  crawls.delete(crawl.id);
  await rm(reportPath(crawl.id), { force: true }).catch(() => undefined);

  return sendJson(response, 200, { id: crawl.id, deleted: true });
};

const route = async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://service');
  const segments = url.pathname.split('/').filter(Boolean);

  if (request.method === 'GET' && url.pathname === '/health') {
    return sendJson(response, 200, {
      status: 'ok',
      crawlerVersion,
      running: runningCount,
      queued: queue.length,
      maxConcurrency: MAX_CONCURRENCY,
    });
  }

  if (segments[0] !== 'crawls') {
    return sendError(response, 404, 'Not found.');
  }

  if (!isAuthorized(request)) {
    return sendError(response, 401, 'Invalid or missing service token.');
  }

  if (segments.length === 1 && request.method === 'POST') {
    return handleCreateCrawl(request, response);
  }

  const crawl = crawls.get(segments[1] ?? '');

  if (!crawl) {
    return sendError(
      response,
      404,
      'Crawl not found. It may have expired or the service restarted.',
    );
  }

  if (segments.length === 2 && request.method === 'GET') {
    return sendJson(response, 200, toPublicCrawl(crawl));
  }

  if (segments.length === 2 && request.method === 'DELETE') {
    return handleDeleteCrawl(response, crawl);
  }

  if (
    segments.length === 3 &&
    segments[2] === 'report' &&
    request.method === 'GET'
  ) {
    return handleGetReport(response, crawl);
  }

  return sendError(response, 404, 'Not found.');
};

const removeExpiredCrawls = async () => {
  const cutoff = Date.now() - RESULT_TTL_MS;

  for (const crawl of crawls.values()) {
    if (crawl.finishedAt && Date.parse(crawl.finishedAt) < cutoff) {
      crawls.delete(crawl.id);
      await rm(reportPath(crawl.id), { force: true }).catch(() => undefined);
    }
  }
};

const detectCrawlerVersion = () =>
  new Promise((resolve) => {
    const child = spawn(BIN, ['--version'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let output = '';

    child.stdout.on('data', (chunk) => {
      output += chunk.toString('utf8');
    });
    child.on('error', () => resolve(null));
    child.on('close', () =>
      resolve(output.match(/\d+\.\d+\.\d+(\.\d+)?/)?.[0] ?? null),
    );
  });

await rm(path.join(DATA_DIR, 'work'), { recursive: true, force: true }).catch(
  () => undefined,
);
await mkdir(DATA_DIR, { recursive: true });

// Crawl state lives in memory, so reports left by a previous process can never be fetched.
for (const file of await readdir(DATA_DIR)) {
  if (file.endsWith('.report.json')) {
    await rm(path.join(DATA_DIR, file), { force: true });
  }
}
crawlerVersion = await detectCrawlerVersion();

const server = createServer((request, response) => {
  route(request, response).catch((error) => {
    console.error(error);

    if (!response.headersSent) {
      sendError(response, 500, 'Unexpected service error.');
    }
  });
});

setInterval(() => void removeExpiredCrawls(), 10 * 60_000).unref();
server.listen(PORT, () => {
  console.log(
    `SiteOne Crawler service listening on :${PORT} (crawler ${crawlerVersion ?? 'not found'}, concurrency ${MAX_CONCURRENCY}, token ${TOKEN ? 'required' : 'off'})`,
  );
});

const shutdown = () => {
  for (const crawl of crawls.values()) {
    crawl.kill?.();
  }

  egressProxy?.close();
  server.close(() => process.exit(0));
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
