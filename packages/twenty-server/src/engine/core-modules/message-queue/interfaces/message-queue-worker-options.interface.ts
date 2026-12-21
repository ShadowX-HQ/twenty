import { type MessageQueueLimiter } from 'src/engine/core-modules/message-queue/types/message-queue-limiter.type';

export interface MessageQueueWorkerOptions {
  concurrency?: number;
  concurrencyConfigVariable?: 'LOGIC_FUNCTION_QUEUE_CONCURRENCY';
  globalConcurrency?: number;
  globalLimiter?: MessageQueueLimiter;
  groupLimiter?: MessageQueueLimiter;
  groupConcurrencyConfigVariable?: 'LOGIC_FUNCTION_MAX_RUNNING_JOBS_PER_APPLICATION';
  lockDuration?: number;
  maxStalledCount?: number;
  boundedShutdownDrain?: boolean;
}
