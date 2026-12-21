import { Injectable, Logger } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { MetricsService } from 'src/engine/core-modules/metrics/metrics.service';
import { MetricsKeys } from 'src/engine/core-modules/metrics/types/metrics-keys.type';
import {
  ThrottlerException,
  ThrottlerExceptionCode,
} from 'src/engine/core-modules/throttler/throttler.exception';
import { ThrottlerService } from 'src/engine/core-modules/throttler/throttler.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

const THROTTLE_LOG_INTERVAL_MS = 60_000;
const MAX_THROTTLE_LOG_ENTRIES = 1_000;

@Injectable()
export class ApplicationJobEnqueueThrottlerService {
  private readonly logger = new Logger(
    ApplicationJobEnqueueThrottlerService.name,
  );
  private readonly lastThrottleLogAtByKey = new Map<string, number>();

  constructor(
    private readonly throttlerService: ThrottlerService,
    private readonly twentyConfigService: TwentyConfigService,
    private readonly metricsService: MetricsService,
  ) {}

  async throttleOrThrow({
    applicationId,
    applicationRegistrationId,
    jobCount = 1,
  }: {
    applicationId: string;
    applicationRegistrationId: string;
    jobCount?: number;
  }): Promise<void> {
    const timeWindow = this.twentyConfigService.get(
      'APPLICATION_JOB_ENQUEUE_RATE_LIMITING_TTL_IN_MS',
    );
    const applicationLimit = this.twentyConfigService.get(
      'APPLICATION_JOB_ENQUEUE_RATE_LIMITING_LIMIT',
    );
    const registrationLimit = this.twentyConfigService.get(
      'APPLICATION_REGISTRATION_JOB_ENQUEUE_RATE_LIMITING_LIMIT',
    );

    const bucketEntries = [
      ...(applicationLimit > 0
        ? [
            {
              label: `app=${applicationLimit}/${timeWindow}ms`,
              bucket: {
                key: `enqueue:throttler:{${applicationRegistrationId}}:application:${applicationId}`,
                burst: applicationLimit,
                refillPerWindow: applicationLimit,
                windowMs: timeWindow,
              },
            },
          ]
        : []),
      ...(registrationLimit > 0
        ? [
            {
              label: `registration=${registrationLimit}/${timeWindow}ms`,
              bucket: {
                key: `enqueue:throttler:{${applicationRegistrationId}}:application-registration`,
                burst: registrationLimit,
                refillPerWindow: registrationLimit,
                windowMs: timeWindow,
              },
            },
          ]
        : []),
    ];

    if (bucketEntries.length === 0) {
      return;
    }

    const [admittedCount, exhaustedIndex] =
      await this.throttlerService.tryConsumeTokenBuckets({
        buckets: bucketEntries.map(({ bucket }) => bucket),
        tokensToConsume: jobCount,
        allowPartial: false,
      });

    if (admittedCount !== jobCount) {
      await this.metricsService.incrementCounterForEvent({
        key: MetricsKeys.JobEnqueueApplicationRateLimited,
        shouldStoreInCache: false,
        attributes: {
          application_id: applicationId,
          application_registration_id: applicationRegistrationId,
        },
      });

      const exhaustedEntry = bucketEntries[exhaustedIndex - 1];
      const now = Date.now();
      const lastLoggedAt = this.lastThrottleLogAtByKey.get(applicationId) ?? 0;

      if (now - lastLoggedAt >= THROTTLE_LOG_INTERVAL_MS) {
        if (this.lastThrottleLogAtByKey.size > MAX_THROTTLE_LOG_ENTRIES) {
          for (const [key, loggedAt] of this.lastThrottleLogAtByKey) {
            if (now - loggedAt >= THROTTLE_LOG_INTERVAL_MS) {
              this.lastThrottleLogAtByKey.delete(key);
            }
          }
        }

        this.lastThrottleLogAtByKey.set(applicationId, now);
        const exhaustedDetail = isDefined(exhaustedEntry)
          ? `bucket ${exhaustedEntry.label}`
          : `limits app=${applicationLimit}/${timeWindow}ms, registration=${registrationLimit}/${timeWindow}ms`;

        this.logger.warn(
          `Enqueue throttled for application ${applicationId} (${jobCount} jobs; ${exhaustedDetail})`,
        );
      }

      throw new ThrottlerException(
        'Application job enqueue limit reached',
        ThrottlerExceptionCode.LIMIT_REACHED,
      );
    }
  }
}
