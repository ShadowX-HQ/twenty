import IORedis from 'ioredis';
import { buildDefaultCampaignSendingSchedule } from 'twenty-shared/utils';
import { v4 as generateUuid } from 'uuid';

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

describe('CampaignSendPacerService (integration)', () => {
  let redisConnection: IORedis;
  let service: CampaignSendPacerService;
  let workspaceId: string;

  beforeAll(() => {
    redisConnection = new IORedis(
      process.env.REDIS_QUEUE_URL ??
        process.env.REDIS_URL ??
        'redis://localhost:6379',
      { maxRetriesPerRequest: null },
    );
    service = new CampaignSendPacerService(
      { getClient: () => redisConnection } as never,
      new CampaignScheduleWindowService(),
    );
  });

  beforeEach(() => {
    workspaceId = generateUuid();
  });

  afterEach(async () => {
    const keys = await redisConnection.keys(`campaign:pacer:${workspaceId}:*`);

    if (keys.length > 0) {
      await redisConnection.del(...keys);
    }
  });

  afterAll(async () => {
    await redisConnection.quit();
  });

  it('executes Lua scripts atomically across concurrent callers at a window boundary', async () => {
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
    const senderKey = 'email_group:pacer-test@example.com';

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        service.reserveSlot({
          workspaceId,
          campaignId: 'camp-1',
          senderKey,
          schedule,
          now,
        }),
      ),
    );

    const admitted = results.filter((result) => result.admitted);
    const nonAdmitted = results.filter((result) => !result.admitted);
    const paced = nonAdmitted
      .map((result) => result.retryAt.toISOString())
      .sort();

    expect(admitted).toHaveLength(1);
    expect(nonAdmitted.every((result) => result.reason === 'PACED')).toBe(true);
    expect(paced).toEqual([
      '2026-12-21T09:00:00.000Z',
      '2026-12-21T09:10:00.000Z',
      '2026-12-21T09:20:00.000Z',
      '2026-12-21T09:30:00.000Z',
    ]);

    const nextSlotRaw = await redisConnection.get(
      `campaign:pacer:${workspaceId}:${senderKey}:next-slot`,
    );

    expect(nextSlotRaw).toBe(String(now.getTime() + 600_000));
  });

  it('clears only the targeted campaign wake queue in Redis', async () => {
    const schedule = buildSchedule();
    const now = new Date('2026-12-20T19:00:00.000Z');
    const senderKey = 'email_group:pacer-test@example.com';

    await service.reserveSlot({
      workspaceId,
      campaignId: 'camp-1',
      senderKey,
      schedule,
      now,
    });
    await service.reserveSlot({
      workspaceId,
      campaignId: 'camp-1',
      senderKey,
      schedule,
      now,
    });
    await service.reserveSlot({
      workspaceId,
      campaignId: 'camp-2',
      senderKey,
      schedule,
      now,
    });

    await service.clearCampaignWakeQueue({
      workspaceId,
      campaignId: 'camp-1',
    });

    expect(
      await redisConnection.get(
        `campaign:pacer:${workspaceId}:${senderKey}:next-slot`,
      ),
    ).not.toBeNull();
    expect(
      await redisConnection.get(
        `campaign:pacer:${workspaceId}:camp-1:${senderKey}:next-wake`,
      ),
    ).toBeNull();
    expect(
      await redisConnection.get(
        `campaign:pacer:${workspaceId}:camp-2:${senderKey}:next-wake`,
      ),
    ).not.toBeNull();
  });
});
