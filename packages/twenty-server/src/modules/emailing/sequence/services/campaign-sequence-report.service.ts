import { Injectable } from '@nestjs/common';

import {
  type CampaignActivityEvent,
  type CampaignActivityType,
  type CampaignOverview,
  type CampaignSequenceDefinition,
  type CampaignStep,
} from 'twenty-shared/types';
import { getCampaignStepOutgoingStepIds, isDefined } from 'twenty-shared/utils';
import { In, IsNull, Not, type FindOptionsWhere } from 'typeorm';

import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { escapeIdentifier } from 'src/engine/workspace-manager/workspace-migration/utils/remove-sql-injection.util';
import { NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { buildCampaignActivity } from 'src/modules/emailing/sequence/utils/build-campaign-activity.util';
import { CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';
import { getCampaignDeliveryTableName } from 'src/modules/emailing/utils/get-campaign-delivery-table-name.util';
import { getCampaignEnrollmentTableName } from 'src/modules/emailing/utils/get-campaign-enrollment-table-name.util';
import { PersonWorkspaceEntity } from 'src/modules/person/standard-objects/person.workspace-entity';

const DEFAULT_ACTIVITY_LIMIT = 100;
const MAX_ACTIVITY_LIMIT = 200;
const ACTIVITY_FETCH_CAP = 5000;

const DELIVERY_ONLY_ACTIVITY_TYPES = new Set<CampaignActivityType>([
  'SENT',
  'OPENED',
  'CLICKED',
  'CONNECTION_ACCEPTED',
  'BOUNCED',
]);

const PROBLEM_ACTIVITY_TYPES = new Set<CampaignActivityType>([
  'BOUNCED',
  'FAILED',
  'SKIPPED',
]);

const ENGAGEMENT_ACTIVITY_TYPES = new Set<CampaignActivityType>([
  'OPENED',
  'CLICKED',
  'REPLIED',
  'CONNECTION_ACCEPTED',
]);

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
    types,
    stepId,
    search,
    limit = DEFAULT_ACTIVITY_LIMIT,
    offset = 0,
  }: {
    workspaceId: string;
    campaignId: string;
    types?: CampaignActivityType[];
    stepId?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<
    (Omit<CampaignActivityEvent, 'occurredAt'> & { occurredAt: Date })[]
  > {
    const safeLimit = Math.min(Math.max(limit, 1), MAX_ACTIVITY_LIMIT);
    const safeOffset = Math.max(offset, 0);
    const normalizedSearch = search?.trim() ?? '';
    const hasTypeFilter = isDefined(types) && types.length > 0;
    const isDeliveryOnlyFilter =
      hasTypeFilter &&
      types.every((type) => DELIVERY_ONLY_ACTIVITY_TYPES.has(type));
    const isProblemFilter =
      hasTypeFilter && types.every((type) => PROBLEM_ACTIVITY_TYPES.has(type));
    const isEngagementFilter =
      hasTypeFilter &&
      types.every((type) => ENGAGEMENT_ACTIVITY_TYPES.has(type));

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      let matchedPersonIds: string[] | null = null;

      if (normalizedSearch.length > 0) {
        const personTable = `${escapeIdentifier(getWorkspaceSchemaName(workspaceId))}.${escapeIdentifier('person')}`;
        const enrollmentTable = getCampaignEnrollmentTableName(workspaceId);
        const escapedSearch = normalizedSearch.replace(/[\\%_]/g, '\\$&');
        const searchPattern = `%${escapedSearch}%`;
        const personRows = await this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(PersonWorkspaceEntity, {
            shouldSkipEventEmission: true,
          })
          .executeRaw<{ id: string }>(
            `SELECT p."id"
             FROM ${personTable} p
             WHERE p."deletedAt" IS NULL
               AND EXISTS (
                 SELECT 1 FROM ${enrollmentTable} e
                 WHERE e."campaignId" = :campaignId
                   AND e."deletedAt" IS NULL
                   AND e."personId" = p."id"
               )
               AND (
                 p."nameFirstName" ILIKE :searchPattern ESCAPE '\\'
                 OR p."nameLastName" ILIKE :searchPattern ESCAPE '\\'
                 OR (COALESCE(p."nameFirstName", '') || ' ' || COALESCE(p."nameLastName", '')) ILIKE :searchPattern ESCAPE '\\'
                 OR p."emailsPrimaryEmail" ILIKE :searchPattern ESCAPE '\\'
               )
             ORDER BY p."id" ASC
             LIMIT 500`,
            { campaignId, searchPattern },
          );

        matchedPersonIds = personRows.map(({ id }) => id);

        if (matchedPersonIds.length === 0) {
          return [];
        }
      }

      const baseDeliveryWhere: FindOptionsWhere<CampaignDeliveryWorkspaceEntity> =
        {
          campaignId,
          ...(isDefined(stepId) ? { stepId } : {}),
          ...(isDefined(matchedPersonIds)
            ? { personId: In(matchedPersonIds) }
            : {}),
        };

      const deliveryWhere:
        | FindOptionsWhere<CampaignDeliveryWorkspaceEntity>
        | FindOptionsWhere<CampaignDeliveryWorkspaceEntity>[] = isProblemFilter
        ? [
            {
              ...baseDeliveryWhere,
              state: In([
                CAMPAIGN_DELIVERY_STATE.FAILED,
                CAMPAIGN_DELIVERY_STATE.SKIPPED,
              ]),
            },
            { ...baseDeliveryWhere, bouncedAt: Not(IsNull()) },
            { ...baseDeliveryWhere, rejectedAt: Not(IsNull()) },
            { ...baseDeliveryWhere, renderingFailedAt: Not(IsNull()) },
          ]
        : isEngagementFilter
          ? [
              { ...baseDeliveryWhere, openedAt: Not(IsNull()) },
              { ...baseDeliveryWhere, clickedAt: Not(IsNull()) },
              { ...baseDeliveryWhere, repliedAt: Not(IsNull()) },
              { ...baseDeliveryWhere, acceptedAt: Not(IsNull()) },
            ]
          : baseDeliveryWhere;

      const enrollmentWhere: FindOptionsWhere<CampaignEnrollmentWorkspaceEntity> =
        {
          campaignId,
          ...(isDefined(matchedPersonIds)
            ? { personId: In(matchedPersonIds) }
            : {}),
        };

      const [sequence, enrollments, deliveries] = await Promise.all([
        this.findSequence(workspaceId, campaignId),
        isDeliveryOnlyFilter
          ? Promise.resolve([])
          : this.workspaceOrmManager
              .getRepositoryWithoutPermissionChecks(
                CampaignEnrollmentWorkspaceEntity,
                { shouldSkipEventEmission: true },
              )
              .find({
                where: enrollmentWhere,
                order: { updatedAt: 'DESC' as const },
                take: ACTIVITY_FETCH_CAP,
              }),
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignDeliveryWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .find({
            where: deliveryWhere,
            order: { updatedAt: 'DESC' as const },
            take: ACTIVITY_FETCH_CAP,
          }),
      ]);

      return buildCampaignActivity({
        sequence,
        enrollments,
        deliveries,
        types,
        stepId,
        offset: safeOffset,
        limit: safeLimit,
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
