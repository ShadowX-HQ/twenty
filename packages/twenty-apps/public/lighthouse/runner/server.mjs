import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';

import { startEgressProxy } from './egress-proxy.mjs';
import { assertPublicTarget, TargetError } from './target-guard.mjs';

const PORT = Number(process.env.PORT ?? 8080);
const TOKEN = process.env.LIGHTHOUSE_RUNNER_TOKEN?.trim() ?? '';
const MAX_CONCURRENCY = Math.max(1, Number(process.env.MAX_CONCURRENCY ?? 1));
const MAX_QUEUE = Math.max(1, Number(process.env.MAX_QUEUE ?? 20));
const AUDIT_TIMEOUT_MS = Math.max(
  30_000,
  Number(process.env.AUDIT_TIMEOUT_MS ?? 120_000),
);
const CHROME_RECYCLE_EVERY = Math.max(
  1,
  Number(process.env.CHROME_RECYCLE_EVERY ?? 25),
);
const ALLOW_PRIVATE_TARGETS = process.env.ALLOW_PRIVATE_TARGETS === 'true';
const ALLOW_UNAUTHENTICATED = process.env.ALLOW_UNAUTHENTICATED === 'true';
const CATEGORY_IDS = {
  PERFORMANCE: 'performance',
  ACCESSIBILITY: 'accessibility',
  BEST_PRACTICES: 'best-practices',
  SEO: 'seo',
};
const DEFAULT_CATEGORIES = Object.values(CATEGORY_IDS);
const CHROME_FLAGS = [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--disable-crash-reporter',
  '--disable-breakpad',
  '--no-first-run',
  '--no-default-browser-check',
];

if (TOKEN === '' && !ALLOW_UNAUTHENTICATED) {
  console.error(
    'Set LIGHTHOUSE_RUNNER_TOKEN, or ALLOW_UNAUTHENTICATED=true to run without one.',
  );
  process.exit(1);
}

const egressProxy = ALLOW_PRIVATE_TARGETS ? null : await startEgressProxy();
const chromeFlags = egressProxy
  ? [
      ...CHROME_FLAGS,
      `--proxy-server=http://${egressProxy.address}`,
      '--proxy-bypass-list=<-loopback>',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    ]
  : CHROME_FLAGS;

let runningCount = 0;
const waiting = [];

const sendJson = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};

const sendError = (response, status, message) =>
  sendJson(response, status, { error: { code: status, message } });

const isAuthorized = (request, url) => {
  if (TOKEN === '') {
    return true;
  }

  const header = request.headers.authorization ?? '';
  const provided = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : (url.searchParams.get('key') ?? '');
  const expected = Buffer.from(TOKEN);
  const actual = Buffer.from(provided);

  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

const acquireSlot = (signal) => {
  if (runningCount < MAX_CONCURRENCY) {
    runningCount += 1;

    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const grant = () => {
      signal.removeEventListener('abort', leave);
      resolve(true);
    };
    const leave = () => {
      waiting.splice(waiting.indexOf(grant), 1);
      resolve(false);
    };

    waiting.push(grant);
    signal.addEventListener('abort', leave, { once: true });
  });
};

const releaseSlot = () => {
  const next = waiting.shift();

  if (next) {
    next();
  } else {
    runningCount -= 1;
  }
};

// PageSpeed returns full audit details; the app only reads scores, metrics and savings, so the rest is dropped.
const trimResult = (lhr) => ({
  lighthouseVersion: lhr.lighthouseVersion,
  requestedUrl: lhr.requestedUrl,
  finalUrl: lhr.finalUrl,
  finalDisplayedUrl: lhr.finalDisplayedUrl,
  fetchTime: lhr.fetchTime,
  runtimeError: lhr.runtimeError,
  runWarnings: lhr.runWarnings,
  configSettings: { formFactor: lhr.configSettings?.formFactor },
  categories: Object.fromEntries(
    Object.entries(lhr.categories ?? {}).map(([key, category]) => [
      key,
      {
        id: category.id,
        title: category.title,
        score: category.score,
        auditRefs: category.auditRefs.map(({ id, weight, group }) => ({
          id,
          weight,
          group,
        })),
      },
    ]),
  ),
  audits: Object.fromEntries(
    Object.entries(lhr.audits ?? {}).map(([key, audit]) => [
      key,
      {
        id: audit.id,
        title: audit.title,
        score: audit.score,
        scoreDisplayMode: audit.scoreDisplayMode,
        displayValue: audit.displayValue,
        numericValue: audit.numericValue,
        metricSavings: audit.metricSavings,
        details: audit.details
          ? {
              type: audit.details.type,
              overallSavingsMs: audit.details.overallSavingsMs,
              overallSavingsBytes: audit.details.overallSavingsBytes,
            }
          : undefined,
      },
    ]),
  ),
});

const idleChromes = [];
const activeChromes = new Set();

const killChrome = async (chrome) => {
  try {
    await chrome.kill();
  } catch {
    // Chrome already exited.
  }
};

const isChromeAlive = (chrome) => {
  try {
    return (
      chrome.process &&
      chrome.process.exitCode === null &&
      chrome.process.signalCode === null
    );
  } catch {
    return false;
  }
};

// Replace existing tabs with a fresh about:blank target so the prior site's heap and timers are dropped.
const resetBrowserTabs = async (port) => {
  try {
    const listResponse = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(2_000),
    });
    const targets = await listResponse.json();
    const pages = targets.filter((target) => target.type === 'page');

    let freshResponse = await fetch(
      `http://127.0.0.1:${port}/json/new?about:blank`,
      {
        method: 'PUT',
        signal: AbortSignal.timeout(2_000),
      },
    );

    if (!freshResponse.ok) {
      freshResponse = await fetch(
        `http://127.0.0.1:${port}/json/new?about:blank`,
        {
          method: 'GET',
          signal: AbortSignal.timeout(2_000),
        },
      );
    }

    if (!freshResponse.ok) {
      return false;
    }

    for (const page of pages) {
      await fetch(`http://127.0.0.1:${port}/json/close/${page.id}`, {
        signal: AbortSignal.timeout(2_000),
      }).catch(() => undefined);
    }

    return true;
  } catch {
    return false;
  }
};

const acquireChrome = async () => {
  while (idleChromes.length > 0) {
    const entry = idleChromes.pop();

    if (
      isChromeAlive(entry.chrome) &&
      (await resetBrowserTabs(entry.chrome.port))
    ) {
      activeChromes.add(entry.chrome);

      return entry;
    }

    await killChrome(entry.chrome);
  }

  const chrome = await chromeLauncher.launch({
    chromeFlags,
    chromePath: process.env.CHROME_PATH || undefined,
  });

  activeChromes.add(chrome);

  return { chrome, uses: 0 };
};

const releaseChrome = async (entry, { recycle }) => {
  activeChromes.delete(entry.chrome);
  entry.uses += 1;

  if (
    recycle ||
    entry.uses >= CHROME_RECYCLE_EVERY ||
    !isChromeAlive(entry.chrome)
  ) {
    await killChrome(entry.chrome);

    return;
  }

  idleChromes.push(entry);
};

const runAudit = async ({ url, strategy, categories, signal }) => {
  const entry = await acquireChrome();
  let timeout;
  let onAbort;
  let recycle = false;

  try {
    if (signal.aborted) {
      recycle = true;
      throw new Error('The client disconnected.');
    }

    const audit = lighthouse(
      url,
      {
        port: entry.chrome.port,
        output: 'json',
        logLevel: 'error',
        onlyCategories: categories,
      },
      strategy === 'desktop' ? desktopConfig : undefined,
    );
    // Prevent orphaned rejections when timeout/abort kills Chrome mid-audit.
    audit.catch(() => {});

    const stopped = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        recycle = true;
        reject(
          new Error(
            `The audit did not finish within ${AUDIT_TIMEOUT_MS / 1000} seconds.`,
          ),
        );
      }, AUDIT_TIMEOUT_MS);
      onAbort = () => {
        recycle = true;
        reject(new Error('The client disconnected.'));
      };

      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    const result = await Promise.race([audit, stopped]);

    if (!result?.lhr) {
      recycle = true;
      throw new Error('Lighthouse returned no result.');
    }

    return result.lhr;
  } catch (error) {
    recycle = true;
    throw error;
  } finally {
    clearTimeout(timeout);
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
    await releaseChrome(entry, { recycle });
  }
};

const readCategories = (url) => {
  const requested = url.searchParams
    .getAll('category')
    .map((category) => CATEGORY_IDS[category.toUpperCase().replace(/-/g, '_')])
    .filter(Boolean);

  return requested.length > 0 ? [...new Set(requested)] : DEFAULT_CATEGORIES;
};

const handleRunPagespeed = async (request, response, url) => {
  if (!isAuthorized(request, url)) {
    return sendError(response, 401, 'Invalid or missing runner token.');
  }

  const rawTarget = url.searchParams.get('url');

  if (!rawTarget) {
    return sendError(response, 400, 'The url parameter is required.');
  }

  let target;

  try {
    target = await assertPublicTarget(rawTarget, {
      allowPrivateTargets: ALLOW_PRIVATE_TARGETS,
    });
  } catch (error) {
    return sendError(
      response,
      400,
      error instanceof TargetError ? error.message : 'Invalid url.',
    );
  }

  if (runningCount >= MAX_CONCURRENCY && waiting.length >= MAX_QUEUE) {
    return sendError(
      response,
      429,
      'The runner queue is full. Try again later.',
    );
  }

  const strategy =
    url.searchParams.get('strategy')?.toLowerCase() === 'desktop'
      ? 'desktop'
      : 'mobile';
  const startedAt = Date.now();
  const clientGone = new AbortController();

  response.on('close', () => {
    if (!response.writableFinished) {
      clientGone.abort();
    }
  });

  if (!(await acquireSlot(clientGone.signal))) {
    return;
  }

  try {
    if (clientGone.signal.aborted) {
      return;
    }

    const lhr = await runAudit({
      url: target.toString(),
      strategy,
      categories: readCategories(url),
      signal: clientGone.signal,
    });

    if (lhr.runtimeError?.code && lhr.runtimeError.code !== 'NO_ERROR') {
      return sendError(
        response,
        500,
        `Lighthouse returned error: ${lhr.runtimeError.code}. ${lhr.runtimeError.message ?? ''}`.trim(),
      );
    }

    console.log(
      `Audited ${target.origin} (${strategy}) in ${Date.now() - startedAt} ms`,
    );

    return sendJson(response, 200, {
      id: target.toString(),
      analysisUTCTimestamp: new Date().toISOString(),
      lighthouseResult: trimResult(lhr),
    });
  } catch (error) {
    if (clientGone.signal.aborted) {
      console.log(`Stopped audit of ${target.origin}: the client disconnected.`);

      return;
    }

    console.error(`Audit of ${target.origin} failed:`, error);

    return sendError(
      response,
      500,
      error instanceof Error ? error.message : 'The audit failed.',
    );
  } finally {
    releaseSlot();
  }
};

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://runner');

  if (request.method === 'GET' && url.pathname === '/health') {
    return sendJson(response, 200, {
      status: 'ok',
      running: runningCount,
      queued: waiting.length,
    });
  }

  if (
    request.method === 'GET' &&
    (url.pathname === '/runPagespeed' || url.pathname.endsWith('/runPagespeed'))
  ) {
    request.socket.setTimeout(0);

    return void handleRunPagespeed(request, response, url).catch((error) => {
      console.error(error);

      if (!response.headersSent) {
        sendError(response, 500, 'Unexpected runner error.');
      }
    });
  }

  return sendError(response, 404, 'Not found.');
});

server.requestTimeout = 0;
server.listen(PORT, () => {
  console.log(
    `Lighthouse runner listening on :${PORT} (concurrency ${MAX_CONCURRENCY}, queue ${MAX_QUEUE}, token ${TOKEN ? 'required' : 'off'})`,
  );
});

const shutdown = () => {
  egressProxy?.close();
  const chromesToKill = [
    ...idleChromes.splice(0).map((entry) => entry.chrome),
    ...activeChromes,
  ];

  activeChromes.clear();
  const forceExit = setTimeout(() => process.exit(0), 5_000).unref();

  void Promise.allSettled(chromesToKill.map((chrome) => killChrome(chrome))).finally(
    () => {
      server.close(() => {
        clearTimeout(forceExit);
        process.exit(0);
      });
      server.closeAllConnections?.();
    },
  );
};

const CDP_TEARDOWN_ERROR =
  /Target closed|Session closed|Connection closed|Protocol error/i;

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason);

  if (CDP_TEARDOWN_ERROR.test(message)) {
    console.warn('Ignored Chrome teardown rejection:', message);

    return;
  }

  console.error('Unhandled rejection in lighthouse runner:', reason);
  process.exit(1);
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
