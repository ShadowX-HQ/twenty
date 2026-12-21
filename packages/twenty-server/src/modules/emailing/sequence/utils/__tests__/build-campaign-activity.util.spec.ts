import { type CampaignSequenceDefinition } from 'twenty-shared/types';

import { buildCampaignActivity } from 'src/modules/emailing/sequence/utils/build-campaign-activity.util';
import { type CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { type CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

const sequence = {
  schemaVersion: 1,
  entryStepId: 'email',
  steps: [
    { id: 'email', name: 'Intro email', type: 'SEND_EMAIL' },
    { id: 'form', name: 'Qualify', type: 'WORKFLOW_ACTION' },
    {
      id: 'condition',
      name: 'Replied',
      type: 'CONDITION',
      settings: {
        branches: [
          { id: 'yes', predicate: { kind: 'REPLIED' } },
          { id: 'no', predicate: { kind: 'ELSE' } },
        ],
      },
    },
  ],
} as unknown as CampaignSequenceDefinition;

const delivery = {
  id: 'delivery',
  personId: 'person',
  stepId: 'email',
  state: 'SENT',
  sentAt: at(1),
  openedAt: at(4),
} as CampaignDeliveryWorkspaceEntity;

const enrollment = {
  id: 'enrollment',
  personId: 'person',
  status: 'WAITING_DELAY',
  enrolledAt: at(0),
  completedAt: null,
  stepHistory: [
    {
      stepId: 'email',
      status: 'COMPLETED',
      deliveryId: 'delivery',
      finishedAt: at(1).toISOString(),
    },
    {
      stepId: 'condition',
      status: 'COMPLETED',
      branchId: 'no',
      finishedAt: at(2).toISOString(),
    },
  ],
  context: {
    stepThreads: {},
    pendingWorkflowRun: {
      stepId: 'form',
      workflowRunId: 'run',
      pollCount: 3,
      startedAt: at(3).toISOString(),
    },
  },
} as unknown as CampaignEnrollmentWorkspaceEntity;

describe('buildCampaignActivity', () => {
  it('merges deliveries and step history, newest first, without repeats', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [enrollment],
      deliveries: [delivery],
      limit: 10,
    });

    expect(
      activity.map(({ type, stepName }) => [type, stepName]),
    ).toStrictEqual([
      ['OPENED', 'Intro email'],
      ['WAITING', 'Qualify'],
      ['CONDITION_NOT_MET', 'Replied'],
      ['SENT', 'Intro email'],
      ['ENROLLED', null],
    ]);
    expect(activity[1].workflowRunId).toBe('run');
  });

  it('reports how a contact left the campaign', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [
        {
          ...enrollment,
          status: 'EXITED_REPLIED',
          completedAt: at(9),
        },
      ],
      deliveries: [],
      limit: 1,
    });

    expect(activity).toStrictEqual([
      expect.objectContaining({ type: 'EXITED', detail: 'EXITED_REPLIED' }),
    ]);
  });

  it('omits finished rows for completed enrollments', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [
        {
          ...enrollment,
          status: 'COMPLETED',
          completedAt: at(9),
        },
      ],
      deliveries: [],
      limit: 10,
    });

    expect(activity.some(({ type }) => type === 'FINISHED')).toBe(false);
  });

  it('includes the outcome reason on bounced deliveries', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [],
      deliveries: [
        {
          ...delivery,
          bouncedAt: at(5),
          outcomeReason: '550 5.7.1 blocked using Spamhaus',
        },
      ],
      limit: 1,
    });

    expect(activity).toStrictEqual([
      expect.objectContaining({
        type: 'BOUNCED',
        detail: '550 5.7.1 blocked using Spamhaus',
      }),
    ]);
  });

  it('prefers outcomeReason over failureReason on failed deliveries', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [],
      deliveries: [
        {
          ...delivery,
          state: 'FAILED',
          sentAt: null,
          openedAt: null,
          failureReason: 'TEMPORARY_ERROR',
          outcomeReason: '421 4.4.2 Connection timed out',
          updatedAt: at(6),
        } as CampaignDeliveryWorkspaceEntity,
      ],
      limit: 10,
    });

    expect(activity).toStrictEqual([
      expect.objectContaining({
        type: 'FAILED',
        detail: '421 4.4.2 Connection timed out',
      }),
    ]);
  });

  it('emits FAILED for rejectedAt or renderingFailedAt when state is not FAILED without duplicating FAILED deliveries', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [],
      deliveries: [
        {
          ...delivery,
          id: 'delivery-rejected',
          state: 'SENT',
          sentAt: null,
          openedAt: null,
          rejectedAt: at(7),
          outcomeReason: 'Recipient suppressed',
        } as CampaignDeliveryWorkspaceEntity,
        {
          ...delivery,
          id: 'delivery-render-failed',
          state: 'QUEUED',
          sentAt: null,
          openedAt: null,
          renderingFailedAt: at(8),
          failureReason: 'TEMPORARY_ERROR',
        } as CampaignDeliveryWorkspaceEntity,
        {
          ...delivery,
          id: 'delivery-already-failed',
          state: 'FAILED',
          sentAt: null,
          openedAt: null,
          rejectedAt: at(9),
          outcomeReason: 'Hard rejected',
          updatedAt: at(9),
        } as CampaignDeliveryWorkspaceEntity,
      ],
      limit: 10,
    });

    expect(activity.map(({ id, type, detail }) => [id, type, detail])).toEqual([
      ['delivery-already-failed:FAILED', 'FAILED', 'Hard rejected'],
      ['delivery-render-failed:FAILED', 'FAILED', 'TEMPORARY_ERROR'],
      ['delivery-rejected:FAILED', 'FAILED', 'Recipient suppressed'],
    ]);
  });

  it('deduplicates EXITED rows when delivery already recorded the reply or bounce', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [
        {
          ...enrollment,
          status: 'EXITED_REPLIED',
          completedAt: at(9),
        },
        {
          ...enrollment,
          id: 'enrollment-bounced',
          personId: 'person-bounced',
          status: 'EXITED_BOUNCED',
          completedAt: at(8),
        },
      ],
      deliveries: [
        {
          ...delivery,
          repliedAt: at(9),
        },
        {
          ...delivery,
          id: 'delivery-bounced',
          personId: 'person-bounced',
          bouncedAt: at(8),
        } as CampaignDeliveryWorkspaceEntity,
      ],
      limit: 20,
    });

    expect(activity.some(({ type }) => type === 'EXITED')).toBe(false);
    expect(activity.some(({ type }) => type === 'REPLIED')).toBe(true);
    expect(activity.some(({ type }) => type === 'BOUNCED')).toBe(true);
  });

  it('filters by types, stepId, and supports offset pagination', () => {
    const activity = buildCampaignActivity({
      sequence,
      enrollments: [enrollment],
      deliveries: [
        delivery,
        {
          ...delivery,
          id: 'delivery-2',
          stepId: 'other-step',
          openedAt: at(6),
        } as CampaignDeliveryWorkspaceEntity,
      ],
      types: ['OPENED'],
      stepId: 'email',
      offset: 0,
      limit: 10,
    });

    expect(activity).toHaveLength(1);
    expect(activity[0]).toMatchObject({
      type: 'OPENED',
      stepName: 'Intro email',
    });

    const paged = buildCampaignActivity({
      sequence,
      enrollments: [enrollment],
      deliveries: [delivery],
      offset: 1,
      limit: 2,
    });

    expect(paged.map(({ type }) => type)).toStrictEqual([
      'WAITING',
      'CONDITION_NOT_MET',
    ]);
  });
});
