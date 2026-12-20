import { buildDefaultCampaignSendingSchedule } from 'twenty-shared/utils';

import { CampaignScheduleWindowService } from 'src/modules/emailing/sequence/services/campaign-schedule-window.service';
import { CampaignSendPacerService } from 'src/modules/emailing/sequence/services/campaign-send-pacer.service';

const buildSchedule = (overrides?: {
  minIntervalSeconds?: number;
  maxIntervalSeconds?: number;
  maxSendsPerDayPerChannel?: number | null;
  windows?: Array<{
    daysOfWeek: Array<0 | 1 | 2 | 3 | 4 | 5 | 6>;
    startTime: string;
    endTime: string;
  }>;
}) => {
  const base = buildDefaultCampaignSendingSchedule('UTC');

  return {
    ...base,
    windows: overrides?.windows ?? [
      {
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6] as Array<0 | 1 | 2 | 3 | 4 | 5 | 6>,
        startTime: '00:00',
        endTime: '23:59',
      },
    ],
    pacing: {
      ...base.pacing,
      mode: 'INTERVAL' as const,
      minIntervalSeconds: overrides?.minIntervalSeconds ?? 600,
      maxIntervalSeconds: overrides?.maxIntervalSeconds ?? 600,
      maxSendsPerDayPerChannel: overrides?.maxSendsPerDayPerChannel ?? null,
    },
  };
};

// Minimal in-memory model matching the Lua scripts' Redis state transitions.
const buildFakeRedis = () => {
  const store = new Map<string, string>();
  const ttls = new Map<string, number>();

  const evalFn = jest.fn(
    async (script: string, numKeys: number, ...rest: string[]) => {
      const keys = rest.slice(0, numKeys);
      const args = rest.slice(numKeys);

      if (numKeys === 1) {
        const [key] = keys;
        const candidateMs = Number(args[0]);
        const ttlSec = Number(args[1]);
        const currentMs = Number(store.get(key) ?? '0');

        if (candidateMs > currentMs) {
          store.set(key, String(candidateMs));
          ttls.set(key, ttlSec);
        }

        return 1;
      }

      const [nextSlotKey, dailyCountKey, nextWakeKey] = keys;
      const nowMs = Number(args[0]);
      const windowStartMs = Number(args[1]);
      const windowEndMs = Number(args[2]);
      const intervalMs = Number(args[3]);
      const dailyCap = Number(args[4]);
      const nextSlotTtlSec = Number(args[5]);
      const dailyTtlSec = Number(args[6]);
      const wakeTtlSec = Number(args[7]);
      const isRetry = Number(args[8]) === 1;
      const nextWindowStartMs = Number(args[9]);

      if (dailyCap > 0) {
        const currentCount = Number(store.get(dailyCountKey) ?? '0');

        if (currentCount >= dailyCap) {
          return [0, 'DAILY_CAP', 0];
        }
      }

      const nextAllowedMs = Number(store.get(nextSlotKey) ?? '0');
      const readyAtMs = Math.max(nowMs, windowStartMs, nextAllowedMs);

      if (readyAtMs <= nowMs) {
        if (nowMs >= windowEndMs) {
          return [0, 'OUTSIDE_WINDOW', nowMs];
        }

        if (intervalMs > 0) {
          store.set(nextSlotKey, String(nowMs + intervalMs));
          ttls.set(nextSlotKey, nextSlotTtlSec);
        }

        if (dailyCap > 0) {
          const incremented = Number(store.get(dailyCountKey) ?? '0') + 1;

          store.set(dailyCountKey, String(incremented));
          if (incremented === 1) {
            ttls.set(dailyCountKey, dailyTtlSec);
          }
        }

        return [1, 'ADMITTED', nowMs];
      }

      if (isRetry) {
        const snappedRetryMs =
          readyAtMs >= windowEndMs && readyAtMs < nextWindowStartMs
            ? nextWindowStartMs
            : readyAtMs;

        return [0, 'PACED', snappedRetryMs];
      }

      const storedWake = Number(store.get(nextWakeKey) ?? '0');
      let wakeMs = Math.max(readyAtMs, storedWake);

      if (wakeMs >= windowEndMs && wakeMs < nextWindowStartMs) {
        wakeMs = nextWindowStartMs;
      }

      const stepMs = intervalMs > 0 ? intervalMs : 1_000;
      const nextWakeValueMs = wakeMs + stepMs;

      store.set(nextWakeKey, String(nextWakeValueMs));
      ttls.set(
        nextWakeKey,
        Math.max(
          wakeTtlSec,
          Math.ceil((nextWakeValueMs - nowMs) / 1_000) + 86_400,
        ),
      );

      return [0, 'PACED', wakeMs];
    },
  );

  const scan = jest.fn(
    async (_cursor: string, _match: string, pattern: string) => {
      const regex = new RegExp(
        `^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`,
      );

      return ['0', [...store.keys()].filter((key) => regex.test(key))];
    },
  );

  const del = jest.fn(async (...keys: string[]) => {
    for (const key of keys) {
      store.delete(key);
      ttls.delete(key);
    }

    return keys.length;
  });

  return { store, ttls, client: { eval: evalFn, scan, del } };
};

describe('CampaignSendPacerService', () => {
  const createService = () => {
    const redis = buildFakeRedis();
    const service = new CampaignSendPacerService(
      { getClient: () => redis.client } as never,
      new CampaignScheduleWindowService(),
    );

    return { redis, service };
  };

  it('does not advance next-slot when deferring queued enrollments', async () => {
    const { redis, service } = createService();
    const schedule = buildSchedule({
      minIntervalSeconds: 600,
      maxIntervalSeconds: 600,
    });
    const now = new Date('2026-12-20T19:00:00.000Z');
    const nextSlotKey =
      'campaign:pacer:ws-1:email_group:a@example.com:next-slot';

    const first = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });

    expect(first).toEqual({ admitted: true, executeAt: now });
    expect(redis.store.get(nextSlotKey)).toBe(String(now.getTime() + 600_000));

    const second = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });
    const third = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });

    expect(second).toEqual({
      admitted: false,
      reason: 'PACED',
      retryAt: new Date('2026-12-20T19:10:00.000Z'),
    });
    expect(third).toEqual({
      admitted: false,
      reason: 'PACED',
      retryAt: new Date('2026-12-20T19:20:00.000Z'),
    });
    // Shared next-slot remains strictly one interval after the actual send.
    expect(redis.store.get(nextSlotKey)).toBe(String(now.getTime() + 600_000));
  });

  it('retries at next allowed time without going to the back of the wake queue', async () => {
    const { service } = createService();
    const schedule = buildSchedule({
      minIntervalSeconds: 600,
      maxIntervalSeconds: 600,
    });
    const start = new Date('2026-12-20T19:00:00.000Z');

    await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now: start,
    });
    await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now: start,
    });
    await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now: start,
    });

    const retried = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      isRetry: true,
      now: new Date('2026-12-20T19:05:00.000Z'),
    });

    expect(retried).toEqual({
      admitted: false,
      reason: 'PACED',
      retryAt: new Date('2026-12-20T19:10:00.000Z'),
    });
  });

  it('snaps staggered wake times across closed window gaps without piling up', async () => {
    const { redis, service } = createService();
    const schedule = buildSchedule({
      minIntervalSeconds: 600,
      maxIntervalSeconds: 600,
      windows: [
        {
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          startTime: '09:00',
          endTime: '17:00',
        },
      ],
    });
    const now = new Date('2026-12-20T16:55:00.000Z');

    const first = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });
    const second = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });
    const third = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });

    expect(first).toEqual({ admitted: true, executeAt: now });
    expect(second).toEqual({
      admitted: false,
      reason: 'PACED',
      retryAt: new Date('2026-12-21T09:00:00.000Z'),
    });
    expect(third).toEqual({
      admitted: false,
      reason: 'PACED',
      retryAt: new Date('2026-12-21T09:10:00.000Z'),
    });
    // Snapping happened in a single Lua EVAL with no follow-up adjustment.
    expect(redis.client.eval).toHaveBeenCalledTimes(3);
  });

  it('returns OUTSIDE_WINDOW when wake cursor crosses a later closed gap', async () => {
    const { redis, service } = createService();
    const schedule = buildSchedule({
      minIntervalSeconds: 600,
      maxIntervalSeconds: 600,
      windows: [
        {
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          startTime: '09:00',
          endTime: '10:00',
        },
      ],
    });
    const now = new Date('2026-12-20T09:55:00.000Z');

    // Put the sender in cooldown and simulate a wake cursor past day 2's close.
    redis.store.set(
      'campaign:pacer:ws-1:email_group:a@example.com:next-slot',
      String(new Date('2026-12-20T10:05:00.000Z').getTime()),
    );
    redis.store.set(
      'campaign:pacer:ws-1:camp-1:email_group:a@example.com:next-wake',
      String(new Date('2026-12-21T10:05:00.000Z').getTime()),
    );

    const result = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });

    expect(result).toEqual({
      admitted: false,
      reason: 'OUTSIDE_WINDOW',
      retryAt: new Date('2026-12-22T09:00:00.000Z'),
    });
    expect(
      redis.store.get(
        'campaign:pacer:ws-1:camp-1:email_group:a@example.com:next-wake',
      ),
    ).toBe(String(new Date('2026-12-22T09:10:00.000Z').getTime()));
  });

  it('snaps isRetry cooldown times across the immediate closed window gap', async () => {
    const { redis, service } = createService();
    const schedule = buildSchedule({
      minIntervalSeconds: 600,
      maxIntervalSeconds: 600,
      windows: [
        {
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          startTime: '09:00',
          endTime: '17:00',
        },
      ],
    });
    const now = new Date('2026-12-20T16:55:00.000Z');

    redis.store.set(
      'campaign:pacer:ws-1:email_group:a@example.com:next-slot',
      String(new Date('2026-12-20T17:05:00.000Z').getTime()),
    );

    const retried = await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      isRetry: true,
      now,
    });

    expect(retried).toEqual({
      admitted: false,
      reason: 'PACED',
      retryAt: new Date('2026-12-21T09:00:00.000Z'),
    });
  });

  it('clears only the targeted campaign wake queue', async () => {
    const { redis, service } = createService();
    const schedule = buildSchedule();
    const now = new Date('2026-12-20T19:00:00.000Z');

    await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });
    await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });
    await service.reserveSlot({
      workspaceId: 'ws-1',
      campaignId: 'camp-2',
      senderKey: 'email_group:a@example.com',
      schedule,
      now,
    });

    await service.clearCampaignWakeQueue({
      workspaceId: 'ws-1',
      campaignId: 'camp-1',
    });

    expect(
      redis.store.has(
        'campaign:pacer:ws-1:email_group:a@example.com:next-slot',
      ),
    ).toBe(true);
    expect(
      redis.store.has(
        'campaign:pacer:ws-1:camp-1:email_group:a@example.com:next-wake',
      ),
    ).toBe(false);
    expect(
      redis.store.has(
        'campaign:pacer:ws-1:camp-2:email_group:a@example.com:next-wake',
      ),
    ).toBe(true);
  });
});
