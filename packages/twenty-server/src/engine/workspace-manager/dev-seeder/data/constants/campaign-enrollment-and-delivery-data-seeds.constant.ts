import {
  type CampaignDeliveryChannel,
  type CampaignEnrollmentStatus,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { CAMPAIGN_FAILURE_REASON } from 'src/engine/core-modules/emailing-domain/constants/campaign-failure-reason.constant';
import { CAMPAIGN_SKIP_REASON } from 'src/engine/core-modules/emailing-domain/constants/campaign-skip-reason.constant';
import { type CampaignDeliveryState } from 'src/engine/core-modules/emailing-domain/types/campaign-delivery-state.type';
import { type CampaignFailureReason } from 'src/engine/core-modules/emailing-domain/types/campaign-failure-reason.type';
import { type CampaignSkipReason } from 'src/engine/core-modules/emailing-domain/types/campaign-skip-reason.type';
import {
  FOUNDER_DIGEST_SENT_AT,
  FOUNDER_DIGEST_STEP_ID,
  MESSAGE_CAMPAIGN_DATA_SEED_IDS,
} from 'src/engine/workspace-manager/dev-seeder/data/constants/message-campaign-data-seeds.constant';
import { MESSAGE_LIST_DATA_SEED_IDS } from 'src/engine/workspace-manager/dev-seeder/data/constants/message-list-data-seeds.constant';
import { MESSAGE_LIST_MEMBER_DATA_SEEDS } from 'src/engine/workspace-manager/dev-seeder/data/constants/message-list-member-data-seeds.constant';
import { PERSON_DATA_SEEDS } from 'src/engine/workspace-manager/dev-seeder/data/constants/person-data-seeds.constant';

type CampaignEnrollmentDataSeed = {
  id: string;
  campaignId: string;
  personId: string;
  sequenceVersionNumber: number;
  status: CampaignEnrollmentStatus;
  currentStepId: string | null;
  currentStepPhase: string | null;
  nextExecutionAt: string | null;
  enrolledAt: string;
  completedAt: string | null;
  exitReason: string | null;
  repliedAt: string | null;
  context: string;
  stepHistory: string;
  createdAt: string;
  updatedAt: string;
};

type CampaignDeliveryDataSeed = {
  id: string;
  campaignId: string;
  personId: string;
  enrollmentId: string;
  stepId: string;
  channel: CampaignDeliveryChannel;
  recipientEmail: string;
  state: CampaignDeliveryState;
  skipReason: CampaignSkipReason | null;
  failureReason: CampaignFailureReason | null;
  outcomeReason: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  bouncedAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  repliedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export const CAMPAIGN_ENROLLMENT_DATA_SEED_COLUMNS: (keyof CampaignEnrollmentDataSeed)[] =
  [
    'id',
    'campaignId',
    'personId',
    'sequenceVersionNumber',
    'status',
    'currentStepId',
    'currentStepPhase',
    'nextExecutionAt',
    'enrolledAt',
    'completedAt',
    'exitReason',
    'repliedAt',
    'context',
    'stepHistory',
    'createdAt',
    'updatedAt',
  ];

export const CAMPAIGN_DELIVERY_DATA_SEED_COLUMNS: (keyof CampaignDeliveryDataSeed)[] =
  [
    'id',
    'campaignId',
    'personId',
    'enrollmentId',
    'stepId',
    'channel',
    'recipientEmail',
    'state',
    'skipReason',
    'failureReason',
    'outcomeReason',
    'sentAt',
    'deliveredAt',
    'bouncedAt',
    'openedAt',
    'clickedAt',
    'repliedAt',
    'createdAt',
    'updatedAt',
  ];

const BASE_TIMESTAMP_MS = new Date(FOUNDER_DIGEST_SENT_AT).getTime();
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const offsetIso = (offsetMs: number) =>
  new Date(BASE_TIMESTAMP_MS + offsetMs).toISOString();

const personById = new Map(
  PERSON_DATA_SEEDS.map((person) => [person.id, person]),
);

const founderRecipients = MESSAGE_LIST_MEMBER_DATA_SEEDS.filter(
  (member) => member.listId === MESSAGE_LIST_DATA_SEED_IDS.FOUNDERS,
)
  .map((member) => personById.get(member.personId))
  .filter(isDefined);

// Mirrors the counts declared on FOUNDER_DIGEST (1 skipped, 1 failed, 1 bounced, rest delivered).
const buildFounderDigestSeeds = (): {
  enrollments: CampaignEnrollmentDataSeed[];
  deliveries: CampaignDeliveryDataSeed[];
} => {
  const enrollments: CampaignEnrollmentDataSeed[] = [];
  const deliveries: CampaignDeliveryDataSeed[] = [];

  founderRecipients.forEach((person, index) => {
    const hexIndex = (index + 1).toString(16).padStart(4, '0');
    const enrollmentId = `20202020-${hexIndex}-4ca1-8102-123456789abc`;
    const deliveryId = `20202020-${hexIndex}-4cd1-8102-123456789abc`;
    const enrolledAt = offsetIso(-15 * MINUTE_MS);
    const attemptAt = offsetIso(index * 2 * MINUTE_MS);

    let enrollmentStatus: CampaignEnrollmentStatus = 'COMPLETED';
    let exitReason: string | null = null;
    let completedAt = attemptAt;
    let repliedAt: string | null = null;
    let stepStatus: 'COMPLETED' | 'FAILED' | 'SKIPPED' = 'COMPLETED';
    let stepError: string | null = null;
    let state: CampaignDeliveryState = CAMPAIGN_DELIVERY_STATE.SENT;
    let skipReason: CampaignSkipReason | null = null;
    let failureReason: CampaignFailureReason | null = null;
    let outcomeReason: string | null = null;
    let sentAt: string | null = null;
    let deliveredAt: string | null = null;
    let bouncedAt: string | null = null;
    let openedAt: string | null = null;
    let clickedAt: string | null = null;
    let updatedAt = attemptAt;

    if (index === 0) {
      state = CAMPAIGN_DELIVERY_STATE.SKIPPED;
      skipReason = CAMPAIGN_SKIP_REASON.SUPPRESSED;
      stepStatus = 'SKIPPED';
    } else if (index === 1) {
      state = CAMPAIGN_DELIVERY_STATE.FAILED;
      failureReason = CAMPAIGN_FAILURE_REASON.TEMPORARY_ERROR;
      outcomeReason = '421 4.4.2 Connection timed out while sending';
      enrollmentStatus = 'FAILED';
      exitReason = 'STEP_FAILED';
      stepStatus = 'FAILED';
      stepError = 'Temporary SMTP error';
    } else if (index === 2) {
      sentAt = attemptAt;
      bouncedAt = offsetIso(index * 2 * MINUTE_MS + 3 * MINUTE_MS);
      outcomeReason = '550 5.1.1 User unknown in virtual mailbox table';
      enrollmentStatus = 'EXITED_BOUNCED';
      exitReason = 'BOUNCED';
      completedAt = bouncedAt;
      updatedAt = bouncedAt;
    } else {
      sentAt = attemptAt;
      deliveredAt = offsetIso(index * 2 * MINUTE_MS + MINUTE_MS);
      updatedAt = deliveredAt;

      if (index === 3 || index === 4) {
        openedAt = offsetIso(index * 2 * MINUTE_MS + 2 * HOUR_MS);
        clickedAt =
          index === 3 ? offsetIso(index * 2 * MINUTE_MS + 3 * HOUR_MS) : null;
        repliedAt = offsetIso(index * 2 * MINUTE_MS + 5 * HOUR_MS);
        enrollmentStatus = 'EXITED_REPLIED';
        exitReason = 'REPLIED';
        completedAt = repliedAt;
        updatedAt = repliedAt;
      } else if (index === 5) {
        openedAt = offsetIso(index * 2 * MINUTE_MS + HOUR_MS);
        clickedAt = offsetIso(index * 2 * MINUTE_MS + 2 * HOUR_MS);
        updatedAt = clickedAt;
      } else if (index >= 6 && index <= 9) {
        openedAt = offsetIso(index * 2 * MINUTE_MS + (index - 4) * HOUR_MS);
        updatedAt = openedAt;
      }
    }

    enrollments.push({
      id: enrollmentId,
      campaignId: MESSAGE_CAMPAIGN_DATA_SEED_IDS.FOUNDER_DIGEST,
      personId: person.id,
      sequenceVersionNumber: 1,
      status: enrollmentStatus,
      currentStepId:
        enrollmentStatus === 'FAILED' ? FOUNDER_DIGEST_STEP_ID : null,
      currentStepPhase: null,
      nextExecutionAt: null,
      enrolledAt,
      completedAt,
      exitReason,
      repliedAt,
      context: JSON.stringify({ stepThreads: {} }),
      stepHistory: JSON.stringify([
        {
          stepId: FOUNDER_DIGEST_STEP_ID,
          stepType: 'SEND_EMAIL',
          status: stepStatus,
          enteredAt: attemptAt,
          finishedAt: attemptAt,
          deliveryId,
          ...(isDefined(stepError) ? { error: stepError } : {}),
        },
      ]),
      createdAt: enrolledAt,
      updatedAt,
    });

    deliveries.push({
      id: deliveryId,
      campaignId: MESSAGE_CAMPAIGN_DATA_SEED_IDS.FOUNDER_DIGEST,
      personId: person.id,
      enrollmentId,
      stepId: FOUNDER_DIGEST_STEP_ID,
      channel: 'EMAIL',
      recipientEmail: person.emailsPrimaryEmail,
      state,
      skipReason,
      failureReason,
      outcomeReason,
      sentAt,
      deliveredAt,
      bouncedAt,
      openedAt,
      clickedAt,
      repliedAt,
      createdAt: attemptAt,
      updatedAt,
    });
  });

  return { enrollments, deliveries };
};

const founderDigestSeeds = buildFounderDigestSeeds();

export const CAMPAIGN_ENROLLMENT_DATA_SEEDS: CampaignEnrollmentDataSeed[] =
  founderDigestSeeds.enrollments;

export const CAMPAIGN_DELIVERY_DATA_SEEDS: CampaignDeliveryDataSeed[] =
  founderDigestSeeds.deliveries;
