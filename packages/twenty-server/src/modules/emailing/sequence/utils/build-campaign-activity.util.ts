import {
  type CampaignActivityEvent,
  type CampaignActivityType,
  type CampaignSequenceDefinition,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { type CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { type CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';

type CampaignActivity = Omit<CampaignActivityEvent, 'occurredAt'> & {
  occurredAt: Date;
};

const DELIVERY_TIMESTAMP_ACTIVITY_TYPES = [
  ['sentAt', 'SENT'],
  ['openedAt', 'OPENED'],
  ['clickedAt', 'CLICKED'],
  ['repliedAt', 'REPLIED'],
  ['acceptedAt', 'CONNECTION_ACCEPTED'],
  ['bouncedAt', 'BOUNCED'],
] as const;

export const buildCampaignActivity = ({
  sequence,
  enrollments,
  deliveries,
  limit,
}: {
  sequence: CampaignSequenceDefinition | null;
  enrollments: CampaignEnrollmentWorkspaceEntity[];
  deliveries: CampaignDeliveryWorkspaceEntity[];
  limit: number;
}): CampaignActivity[] => {
  const stepById = new Map(
    (sequence?.steps ?? []).map((step) => [step.id, step]),
  );
  const activities: CampaignActivity[] = [];

  const addActivity = ({
    id,
    personId,
    type,
    occurredAt,
    stepId,
    detail = null,
    workflowRunId = null,
  }: {
    id: string;
    personId: string;
    type: CampaignActivityType;
    occurredAt: Date | string;
    stepId?: string | null;
    detail?: string | null;
    workflowRunId?: string | null;
  }) => {
    activities.push({
      id,
      personId,
      type,
      occurredAt: new Date(occurredAt),
      stepName: isDefined(stepId) ? (stepById.get(stepId)?.name ?? null) : null,
      detail,
      workflowRunId,
    });
  };

  for (const delivery of deliveries) {
    const { personId, stepId } = delivery;

    for (const [timestampKey, type] of DELIVERY_TIMESTAMP_ACTIVITY_TYPES) {
      const occurredAt = delivery[timestampKey];

      if (isDefined(occurredAt)) {
        addActivity({
          id: `${delivery.id}:${type}`,
          personId,
          stepId,
          type,
          occurredAt,
          detail: type === 'BOUNCED' ? (delivery.outcomeReason ?? null) : null,
        });
      }
    }

    if (
      delivery.state === CAMPAIGN_DELIVERY_STATE.FAILED ||
      delivery.state === CAMPAIGN_DELIVERY_STATE.SKIPPED
    ) {
      addActivity({
        id: `${delivery.id}:${delivery.state}`,
        personId,
        stepId,
        type: delivery.state,
        occurredAt: delivery.updatedAt,
        detail: delivery.failureReason ?? delivery.skipReason,
      });
    }
  }

  for (const enrollment of enrollments) {
    const { personId, status } = enrollment;

    addActivity({
      id: `${enrollment.id}:ENROLLED`,
      personId,
      type: 'ENROLLED',
      occurredAt: enrollment.enrolledAt,
    });

    (enrollment.stepHistory ?? []).forEach((entry, index) => {
      // A step that produced a delivery is already described by it.
      if (isDefined(entry.deliveryId)) {
        return;
      }

      const step = stepById.get(entry.stepId);
      const isElseBranch =
        step?.type === 'CONDITION' &&
        step.settings.branches.find((branch) => branch.id === entry.branchId)
          ?.predicate.kind === 'ELSE';

      addActivity({
        id: `${enrollment.id}:${index}`,
        personId,
        stepId: entry.stepId,
        type: isDefined(entry.branchId)
          ? isElseBranch
            ? 'CONDITION_NOT_MET'
            : 'CONDITION_MET'
          : entry.status,
        occurredAt: entry.finishedAt,
        detail: entry.error ?? null,
      });
    });

    const pendingRun = enrollment.context?.pendingWorkflowRun;

    if (
      isDefined(pendingRun) &&
      (status === 'WAITING_DELAY' || status === 'PAUSED')
    ) {
      addActivity({
        id: `${enrollment.id}:WAITING`,
        personId,
        stepId: pendingRun.stepId,
        type: 'WAITING',
        occurredAt: pendingRun.startedAt ?? enrollment.updatedAt,
        workflowRunId: pendingRun.workflowRunId,
      });
    }

    // Failed enrollments are described by the step that failed; completed ones
    // duplicate the final step and drown out actionable events.
    if (
      isDefined(enrollment.completedAt) &&
      status !== 'FAILED' &&
      status !== 'COMPLETED'
    ) {
      addActivity({
        id: `${enrollment.id}:${status}`,
        personId,
        type: 'EXITED',
        occurredAt: enrollment.completedAt,
        detail: status,
      });
    }
  }

  return activities
    .sort(
      (first, second) =>
        second.occurredAt.getTime() - first.occurredAt.getTime(),
    )
    .slice(0, limit);
};
