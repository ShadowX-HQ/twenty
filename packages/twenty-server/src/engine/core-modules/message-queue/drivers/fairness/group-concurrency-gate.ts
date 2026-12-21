import { Logger } from '@nestjs/common';

import { type RedisClient } from 'bullmq';

import { GROUP_CONCURRENCY_ACQUIRE_SCRIPT } from 'src/engine/core-modules/message-queue/drivers/fairness/group-concurrency-script.constant';
import { type MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { runRedisScript } from 'src/engine/core-modules/message-queue/utils/run-redis-script.util';

export const GROUP_CONCURRENCY_LEASE_MS = 2 * 60 * 1000;
export const GROUP_CONCURRENCY_RENEW_INTERVAL_MS = 30 * 1000;
export const GROUP_CONCURRENCY_RETRY_DELAY_MS = 1 * 1000;

type GroupConcurrencyGateOptions = {
  getClient: (queueName: MessageQueue) => Promise<RedisClient>;
  keyPrefix: string;
};

// Running jobs are tracked as leases so a crashed worker frees its slots
// without anyone having to release them.
export class GroupConcurrencyGate {
  private readonly logger = new Logger(GroupConcurrencyGate.name);

  constructor(private readonly options: GroupConcurrencyGateOptions) {}

  async acquire({
    queueName,
    groupKey,
    jobId,
    maxRunning,
  }: {
    queueName: MessageQueue;
    groupKey: string;
    jobId: string;
    maxRunning: number;
  }): Promise<boolean> {
    try {
      const acquired = await runRedisScript({
        client: await this.options.getClient(queueName),
        script: GROUP_CONCURRENCY_ACQUIRE_SCRIPT,
        keys: [this.buildRunningKey(queueName, groupKey)],
        args: [jobId, maxRunning, GROUP_CONCURRENCY_LEASE_MS],
      });

      return Number(acquired) === 1;
    } catch (error) {
      this.logger.warn(
        `Failed to check the running jobs of ${groupKey} on queue ${queueName}, running the job anyway: ${error instanceof Error ? error.message : String(error)}`,
      );

      return true;
    }
  }

  async release({
    queueName,
    groupKey,
    jobId,
  }: {
    queueName: MessageQueue;
    groupKey: string;
    jobId: string;
  }): Promise<void> {
    try {
      const client = await this.options.getClient(queueName);

      await client.runCommand('zrem', [
        this.buildRunningKey(queueName, groupKey),
        jobId,
      ]);
    } catch (error) {
      this.logger.warn(
        `Failed to release job ${jobId} of ${groupKey} on queue ${queueName}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private buildRunningKey(queueName: MessageQueue, groupKey: string): string {
    return `${this.options.keyPrefix}:${queueName}:fair:running:${groupKey}`;
  }
}
