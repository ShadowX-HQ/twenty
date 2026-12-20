import { Injectable, Logger } from '@nestjs/common';

import { type CampaignSendingSchedule } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { RedisClientService } from 'src/engine/core-modules/redis-client/redis-client.service';
import { CampaignScheduleWindowService } from 'src/modules/emailing/sequence/services/campaign-schedule-window.service';

export type CampaignSendSlotReservation =
  | {
      admitted: true;
      executeAt: Date;
    }
  | {
      admitted: false;
      retryAt: Date;
      reason: 'OUTSIDE_WINDOW' | 'DAILY_CAP' | 'PACED';
    };

// Only advances nextSlotKey when a send is admitted right now so paused,
// canceled, or crashed enrollments can never strand future slots. Waiting
// enrollments stagger on a per-campaign wake cursor instead.
const RESERVE_CAMPAIGN_SEND_SLOT_LUA = `
local nextSlotKey = KEYS[1]
local dailyCountKey = KEYS[2]
local nextWakeKey = KEYS[3]

local nowMs = tonumber(ARGV[1])
local windowStartMs = tonumber(ARGV[2])
local windowEndMs = tonumber(ARGV[3])
local intervalMs = tonumber(ARGV[4])
local dailyCap = tonumber(ARGV[5])
local nextSlotTtlSec = tonumber(ARGV[6])
local dailyTtlSec = tonumber(ARGV[7])
local wakeTtlSec = tonumber(ARGV[8])
local isRetry = tonumber(ARGV[9]) == 1
local nextWindowStartMs = tonumber(ARGV[10])

if dailyCap > 0 then
  local currentCount = tonumber(redis.call('GET', dailyCountKey) or '0')
  if currentCount >= dailyCap then
    return { 0, 'DAILY_CAP', 0 }
  end
end

local nextAllowedMs = tonumber(redis.call('GET', nextSlotKey) or '0')
local readyAtMs = nowMs
if windowStartMs > readyAtMs then
  readyAtMs = windowStartMs
end
if nextAllowedMs > readyAtMs then
  readyAtMs = nextAllowedMs
end

if readyAtMs <= nowMs then
  if nowMs >= windowEndMs then
    return { 0, 'OUTSIDE_WINDOW', nowMs }
  end

  if intervalMs > 0 then
    redis.call('SET', nextSlotKey, tostring(nowMs + intervalMs), 'EX', nextSlotTtlSec)
  end

  if dailyCap > 0 then
    local incremented = redis.call('INCR', dailyCountKey)
    if incremented == 1 then
      redis.call('EXPIRE', dailyCountKey, dailyTtlSec)
    end
  end

  return { 1, 'ADMITTED', nowMs }
end

if isRetry then
  if readyAtMs >= windowEndMs and readyAtMs < nextWindowStartMs then
    return { 0, 'PACED', nextWindowStartMs }
  end
  return { 0, 'PACED', readyAtMs }
end

local storedWake = tonumber(redis.call('GET', nextWakeKey) or '0')
local wakeMs = readyAtMs
if storedWake > wakeMs then
  wakeMs = storedWake
end

if wakeMs >= windowEndMs and wakeMs < nextWindowStartMs then
  wakeMs = nextWindowStartMs
end

local nextWakeStepMs = intervalMs
if nextWakeStepMs <= 0 then
  nextWakeStepMs = 1000
end
local nextWakeValueMs = wakeMs + nextWakeStepMs
local effectiveWakeTtlSec = math.max(wakeTtlSec, math.ceil((nextWakeValueMs - nowMs) / 1000) + 86400)
redis.call('SET', nextWakeKey, tostring(nextWakeValueMs), 'EX', effectiveWakeTtlSec)

return { 0, 'PACED', wakeMs }
`;

const ADVANCE_IF_GREATER_LUA = `
local key = KEYS[1]
local candidateMs = tonumber(ARGV[1])
local ttlSec = tonumber(ARGV[2])

local currentMs = tonumber(redis.call('GET', key) or '0')
if candidateMs > currentMs then
  redis.call('SET', key, tostring(candidateMs), 'EX', ttlSec)
end
return 1
`;

const ONE_DAY_SECONDS = 24 * 60 * 60;
const TWO_DAYS_SECONDS = 2 * ONE_DAY_SECONDS;
const SEVEN_DAYS_SECONDS = 7 * ONE_DAY_SECONDS;

@Injectable()
export class CampaignSendPacerService {
  private readonly logger = new Logger(CampaignSendPacerService.name);

  constructor(
    private readonly redisClientService: RedisClientService,
    private readonly scheduleWindowService: CampaignScheduleWindowService,
  ) {}

  async reserveSlot({
    workspaceId,
    campaignId,
    senderKey,
    schedule,
    isRetry = false,
    now = new Date(),
  }: {
    workspaceId: string;
    campaignId?: string;
    senderKey: string;
    schedule: CampaignSendingSchedule;
    isRetry?: boolean;
    now?: Date;
  }): Promise<CampaignSendSlotReservation> {
    const bounds = this.scheduleWindowService.getCurrentOrNextWindowBounds({
      now,
      schedule,
    });
    const nextWindow = this.scheduleWindowService.getCurrentOrNextWindowBounds({
      now: new Date(bounds.windowEnd.getTime() + 1_000),
      schedule,
    });

    const intervalMs = this.computeIntervalMs(schedule);
    const dailyCap = schedule.pacing.maxSendsPerDayPerChannel ?? 0;

    const nextSlotKey = `campaign:pacer:${workspaceId}:${senderKey}:next-slot`;
    const dailyCountKey = `campaign:pacer:${workspaceId}:${senderKey}:daily:${bounds.localDateKey}`;
    const nextWakeKey = `campaign:pacer:${workspaceId}:${campaignId ?? 'global'}:${senderKey}:next-wake`;

    try {
      const client = this.redisClientService.getClient();
      const rawResult = (await client.eval(
        RESERVE_CAMPAIGN_SEND_SLOT_LUA,
        3,
        nextSlotKey,
        dailyCountKey,
        nextWakeKey,
        String(now.getTime()),
        String(bounds.windowStart.getTime()),
        String(bounds.windowEnd.getTime()),
        String(intervalMs),
        String(dailyCap),
        String(SEVEN_DAYS_SECONDS),
        String(TWO_DAYS_SECONDS),
        String(ONE_DAY_SECONDS),
        isRetry ? '1' : '0',
        String(nextWindow.windowStart.getTime()),
      )) as [number, string, number];

      const [admittedFlag, status, executeAtMs] = rawResult;

      if (admittedFlag === 1) {
        return {
          admitted: true,
          executeAt: new Date(Number(executeAtMs)),
        };
      }

      if (status === 'DAILY_CAP') {
        const retryAt = this.scheduleWindowService.computeNextDayWindowStart({
          now,
          schedule,
        });

        return {
          admitted: false,
          retryAt,
          reason: 'DAILY_CAP',
        };
      }

      if (status === 'PACED') {
        const wakeAt = new Date(Number(executeAtMs));
        const snappedWakeAt =
          this.scheduleWindowService.computeNextEligibleSendTime({
            now: wakeAt,
            schedule,
          });

        if (snappedWakeAt.getTime() > wakeAt.getTime()) {
          if (!isRetry) {
            const nextAfterSnapMs =
              snappedWakeAt.getTime() + Math.max(intervalMs, 1_000);
            const ttlSec = Math.max(
              ONE_DAY_SECONDS,
              Math.ceil((nextAfterSnapMs - now.getTime()) / 1_000) +
                ONE_DAY_SECONDS,
            );

            await client.eval(
              ADVANCE_IF_GREATER_LUA,
              1,
              nextWakeKey,
              String(nextAfterSnapMs),
              String(ttlSec),
            );
          }

          // Crossed a window gap past nextWindowStartMs; drop SEND_SLOT_RETRY
          // so concurrent callers re-stagger instead of looping together.
          return {
            admitted: false,
            retryAt: snappedWakeAt,
            reason: 'OUTSIDE_WINDOW',
          };
        }

        return {
          admitted: false,
          retryAt: snappedWakeAt,
          reason: 'PACED',
        };
      }

      return {
        admitted: false,
        retryAt: nextWindow.windowStart,
        reason: 'OUTSIDE_WINDOW',
      };
    } catch (error) {
      this.logger.warn(
        `Campaign send pacer Redis error for ${senderKey}; falling back to immediate admission: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return {
        admitted: true,
        executeAt: now,
      };
    }
  }

  async clearCampaignWakeQueue({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<void> {
    try {
      const client = this.redisClientService.getClient();
      const pattern = `campaign:pacer:${workspaceId}:${campaignId}:*:next-wake`;
      let cursor = '0';

      do {
        const [nextCursor, keys] = await client.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          100,
        );

        cursor = nextCursor;

        if (keys.length > 0) {
          await client.del(...keys);
        }
      } while (cursor !== '0');
    } catch (error) {
      this.logger.warn(
        `Failed to clear campaign wake queue for ${campaignId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private computeIntervalMs(schedule: CampaignSendingSchedule): number {
    if (schedule.pacing.mode === 'IMMEDIATE_BATCH') {
      return 0;
    }

    const minSeconds = Math.max(0, schedule.pacing.minIntervalSeconds);
    const maxSeconds = Math.max(minSeconds, schedule.pacing.maxIntervalSeconds);

    if (!isDefined(maxSeconds) || maxSeconds === minSeconds) {
      return minSeconds * 1_000;
    }

    const randomSeconds =
      minSeconds + Math.random() * (maxSeconds - minSeconds);

    return Math.round(randomSeconds * 1_000);
  }
}
