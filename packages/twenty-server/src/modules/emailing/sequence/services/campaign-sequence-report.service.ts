import { Injectable } from '@nestjs/common';

import {
  type CampaignActivityEvent,
  type CampaignOverview,
  type CampaignSequenceDefinition,
  type CampaignStep,
} from 'twenty-shared/types';
import { getCampaignStepOutgoingStepIds, isDefined } from 'twenty-shared/utils';

import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { buildCampaignActivity } from 'src/modules/emailing/sequence/utils/build-campaign-activity.util';
import { CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';
import { getCampaignDeliveryTableName } from 'src/modules/emailing/utils/get-campaign-delivery-table-name.util';
import { getCampaignEnrollmentTableName } from 'src/modules/emailing/utils/get-campaign-enrollment-table-name.util';

const ACTIVITY_LIMIT = 100;

type CampaignEnrollmentAggregateRow = {
  enrolledCount: string;
  inProgressCount: string;
  completedCount: string;
  repliedCount: string;
  heldForCreditsCount: string;
};

type CampaignDeliveryAggregateRow = {
  deliveredCount: string;
  bouncedCount: string;
  failedCount: string;
};

// Breadth first from the entry step, which is the order the canvas reads in.
const sortStepsByFlow = (
  sequence: CampaignSequenceDefinition,
): CampaignStep[] => {
  const stepById = new Map(sequence.steps.map((step) => [step.id, step]));
  const orderedSteps = new Set<CampaignStep>();
  const pendingStepIds = isDefined(sequence.entryStepId)
    ? [sequence.entryStepId]
    : [];

  for (let index = 0; index < pendingStepIds.length; index++) {
    const step = stepById.get(pendingStepIds[index]);

    if (isDefined(step) && !orderedSteps.has(step)) {
      orderedSteps.add(step);
      pendingStepIds.push(...getCampaignStepOutgoingStepIds(step));
    }
  }

  return [...orderedSteps];
};

@Injectable()
export class CampaignSequenceReportService {
  constructor(
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly lifecycleService: CampaignSequenceLifecycleService,
  ) {}

  async getOverview({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<CampaignOverview> {
    const metrics = await this.lifecycleService.getStepMetrics({
      workspaceId,
      campaignId,
    });
    const metricsByStepId = new Map(
      metrics.map((metric) => [metric.stepId, metric]),
    );
    const inProgressStatusParams = Object.fromEntries(
      NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES.map((status, index) => [
        `inProgressStatus${index}`,
        status,
      ]),
    );
    const inProgressPlaceholders = Object.keys(inProgressStatusParams)
      .map((key) => `:${key}`)
      .join(', ');

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const [sequence, enrollmentRows, deliveryRows] = await Promise.all([
        this.findSequence(workspaceId, campaignId),
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignEnrollmentWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .executeRaw<CampaignEnrollmentAggregateRow>(
            `SELECT
              COUNT(*) AS "enrolledCount",
              COUNT(*) FILTER (WHERE "status" IN (${inProgressPlaceholders})) AS "inProgressCount",
              COUNT(*) FILTER (WHERE "status" = :completedStatus) AS "completedCount",
              COUNT(*) FILTER (WHERE "repliedAt" IS NOT NULL OR "status" = :exitedRepliedStatus) AS "repliedCount",
              COUNT(*) FILTER (WHERE "status" = :waitingSendSlotStatus AND ("context"->>'isHeldForCredits') = 'true') AS "heldForCreditsCount"
            FROM ${getCampaignEnrollmentTableName(workspaceId)}
            WHERE "campaignId" = :campaignId AND "deletedAt" IS NULL`,
            {
              campaignId,
              completedStatus: 'COMPLETED',
              exitedRepliedStatus: 'EXITED_REPLIED',
              waitingSendSlotStatus: 'WAITING_SEND_SLOT',
              ...inProgressStatusParams,
            },
          ),
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignDeliveryWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .executeRaw<CampaignDeliveryAggregateRow>(
            `SELECT
              COUNT(*) FILTER (WHERE "deliveredAt" IS NOT NULL AND "bouncedAt" IS NULL) AS "deliveredCount",
              COUNT("bouncedAt") AS "bouncedCount",
              COUNT(*) FILTER (WHERE "state" = :failedState OR "rejectedAt" IS NOT NULL OR "renderingFailedAt" IS NOT NULL) AS "failedCount"
            FROM ${getCampaignDeliveryTableName(workspaceId)}
            WHERE "campaignId" = :campaignId AND "deletedAt" IS NULL`,
            {
              campaignId,
              failedState: CAMPAIGN_DELIVERY_STATE.FAILED,
            },
          ),
      ]);

      const enrollmentCounts = enrollmentRows[0];
      const deliveryCounts = deliveryRows[0];
      const orderedSteps = isDefined(sequence) ? sortStepsByFlow(sequence) : [];
      const emailSteps = orderedSteps.filter(
        (step) => step.type === 'SEND_EMAIL',
      );

      return {
        enrolledCount: Number(enrollmentCounts?.enrolledCount ?? 0),
        inProgressCount: Number(enrollmentCounts?.inProgressCount ?? 0),
        completedCount: Number(enrollmentCounts?.completedCount ?? 0),
        deliveredCount: Number(deliveryCounts?.deliveredCount ?? 0),
        bouncedCount: Number(deliveryCounts?.bouncedCount ?? 0),
        failedCount: Number(deliveryCounts?.failedCount ?? 0),
        repliedCount: Number(enrollmentCounts?.repliedCount ?? 0),
        heldForCreditsCount: Number(enrollmentCounts?.heldForCreditsCount ?? 0),
        hasOpenTracking: emailSteps.some((step) => step.settings.trackOpens),
        hasClickTracking: emailSteps.some((step) => step.settings.trackClicks),
        steps: orderedSteps.map(({ id, name, type }) => {
          const metric = metricsByStepId.get(id);

          return {
            stepId: id,
            name,
            type,
            reachedCount: metric?.enrolledCount ?? 0,
            waitingCount:
              (metric?.waitingDelayCount ?? 0) +
              (metric?.waitingSendSlotCount ?? 0),
            sentCount: metric?.sentCount ?? 0,
            openedCount: metric?.openedCount ?? 0,
            clickedCount: metric?.clickedCount ?? 0,
            repliedCount: metric?.repliedCount ?? 0,
            failedCount: metric?.failedCount ?? 0,
          };
        }),
      };
    }, buildSystemAuthContext(workspaceId));
  }

  async getActivity({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<
    (Omit<CampaignActivityEvent, 'occurredAt'> & { occurredAt: Date })[]
  > {
    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const latestOfCampaign = {
        where: { campaignId },
        order: { updatedAt: 'DESC' as const },
        take: ACTIVITY_LIMIT,
      };

      const [sequence, enrollments, deliveries] = await Promise.all([
        this.findSequence(workspaceId, campaignId),
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignEnrollmentWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .find(latestOfCampaign),
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignDeliveryWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .find(latestOfCampaign),
      ]);

      return buildCampaignActivity({
        sequence,
        enrollments,
        deliveries,
        limit: ACTIVITY_LIMIT,
      });
    }, buildSystemAuthContext(workspaceId));
  }

  private async findSequence(
    workspaceId: string,
    campaignId: string,
  ): Promise<CampaignSequenceDefinition | null> {
    const campaign = await this.workspaceOrmManager
      .getRepositoryWithoutPermissionChecks(MessageCampaignWorkspaceEntity)
      .findOneBy({ id: campaignId });

    if (!isDefined(campaign)) {
      return null;
    }

    return this.lifecycleService.resolveLiveSequence({
      workspaceId,
      campaign,
    });
  }
}
