import { buildDefaultOneStepEmailSequence } from 'twenty-shared/utils';

import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { CampaignSequenceReportService } from 'src/modules/emailing/sequence/services/campaign-sequence-report.service';
import { CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';
import { PersonWorkspaceEntity } from 'src/modules/person/standard-objects/person.workspace-entity';

const WORKSPACE_ID = '20202020-0000-0000-0000-000000000001';
const CAMPAIGN_ID = '20202020-0000-0000-0000-000000000002';

const buildSequence = ({
  trackOpens,
  trackClicks,
}: {
  trackOpens: boolean;
  trackClicks: boolean;
}) => {
  const sequence = buildDefaultOneStepEmailSequence({
    fromAddress: 'sales@example.com',
    subject: 'Hello',
    bodyTemplate: 'Hello',
    stepId: 'step-1',
  });

  return {
    ...sequence,
    steps: [
      {
        ...sequence.steps[0],
        settings: {
          ...sequence.steps[0].settings,
          trackOpens,
          trackClicks,
        },
      },
    ],
  };
};

describe('CampaignSequenceReportService.getOverview', () => {
  it('aggregates enrollment and delivery counts with SQL and exposes tracking flags', async () => {
    const enrollmentExecuteRaw = jest.fn().mockResolvedValue([
      {
        enrolledCount: '12',
        inProgressCount: '5',
        completedCount: '4',
        repliedCount: '3',
        heldForCreditsCount: '1',
      },
    ]);
    const deliveryExecuteRaw = jest.fn().mockResolvedValue([
      {
        deliveredCount: '9',
        bouncedCount: '2',
        failedCount: '1',
      },
    ]);
    const campaignRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: CAMPAIGN_ID }),
    };
    const workspaceOrmManager = {
      executeInWorkspaceContext: jest.fn((callback: () => unknown) =>
        callback(),
      ),
      getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) => {
        if (entity === CampaignEnrollmentWorkspaceEntity) {
          return { executeRaw: enrollmentExecuteRaw };
        }
        if (entity === CampaignDeliveryWorkspaceEntity) {
          return { executeRaw: deliveryExecuteRaw };
        }
        if (entity === MessageCampaignWorkspaceEntity) {
          return campaignRepository;
        }
        throw new Error('Unexpected entity');
      }),
    };
    const lifecycleService = {
      getStepMetrics: jest.fn().mockResolvedValue([
        {
          stepId: 'step-1',
          enrolledCount: 12,
          waitingDelayCount: 3,
          waitingSendSlotCount: 2,
          sentCount: 10,
          openedCount: 4,
          clickedCount: 1,
          repliedCount: 3,
          failedCount: 1,
        },
      ]),
      resolveLiveSequence: jest
        .fn()
        .mockResolvedValue(
          buildSequence({ trackOpens: false, trackClicks: true }),
        ),
    };

    const service = new CampaignSequenceReportService(
      workspaceOrmManager as never,
      lifecycleService as never,
    );

    const overview = await service.getOverview({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
    });

    expect(enrollmentExecuteRaw).toHaveBeenCalledTimes(1);
    const [enrollmentSql, enrollmentParams] =
      enrollmentExecuteRaw.mock.calls[0];
    expect(enrollmentSql).toContain('COUNT(*) FILTER');
    expect(enrollmentSql).toContain('"deletedAt" IS NULL');
    expect(enrollmentParams).toMatchObject({
      campaignId: CAMPAIGN_ID,
      completedStatus: 'COMPLETED',
      exitedRepliedStatus: 'EXITED_REPLIED',
      waitingSendSlotStatus: 'WAITING_SEND_SLOT',
    });

    expect(deliveryExecuteRaw).toHaveBeenCalledTimes(1);
    const [deliverySql, deliveryParams] = deliveryExecuteRaw.mock.calls[0];
    expect(deliverySql).toContain('"deletedAt" IS NULL');
    expect(deliveryParams).toMatchObject({
      campaignId: CAMPAIGN_ID,
      failedState: CAMPAIGN_DELIVERY_STATE.FAILED,
    });

    expect(overview).toEqual({
      enrolledCount: 12,
      inProgressCount: 5,
      completedCount: 4,
      deliveredCount: 9,
      bouncedCount: 2,
      failedCount: 1,
      repliedCount: 3,
      heldForCreditsCount: 1,
      hasOpenTracking: false,
      hasClickTracking: true,
      steps: [
        {
          stepId: 'step-1',
          name: 'Send Email',
          type: 'SEND_EMAIL',
          reachedCount: 12,
          waitingCount: 5,
          sentCount: 10,
          openedCount: 4,
          clickedCount: 1,
          repliedCount: 3,
          failedCount: 1,
        },
      ],
    });
  });

  it('defaults counts to zero and tracking flags to false when no sequence or rows exist', async () => {
    const workspaceOrmManager = {
      executeInWorkspaceContext: jest.fn((callback: () => unknown) =>
        callback(),
      ),
      getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) => {
        if (entity === MessageCampaignWorkspaceEntity) {
          return { findOneBy: jest.fn().mockResolvedValue(null) };
        }
        return { executeRaw: jest.fn().mockResolvedValue([]) };
      }),
    };
    const lifecycleService = {
      getStepMetrics: jest.fn().mockResolvedValue([]),
      resolveLiveSequence: jest.fn().mockResolvedValue(null),
    };

    const service = new CampaignSequenceReportService(
      workspaceOrmManager as never,
      lifecycleService as never,
    );

    const overview = await service.getOverview({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
    });

    expect(overview).toEqual({
      enrolledCount: 0,
      inProgressCount: 0,
      completedCount: 0,
      deliveredCount: 0,
      bouncedCount: 0,
      failedCount: 0,
      repliedCount: 0,
      heldForCreditsCount: 0,
      hasOpenTracking: false,
      hasClickTracking: false,
      steps: [],
    });
  });
});

describe('CampaignSequenceReportService.getActivity', () => {
  it('queries enrollments and includes rejectedAt and renderingFailedAt for problems filter', async () => {
    const findEnrollments = jest.fn().mockResolvedValue([]);
    const findDeliveries = jest.fn().mockResolvedValue([]);
    const workspaceOrmManager = {
      executeInWorkspaceContext: jest.fn((callback: () => unknown) =>
        callback(),
      ),
      getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) => {
        if (entity === CampaignEnrollmentWorkspaceEntity) {
          return { find: findEnrollments };
        }
        if (entity === CampaignDeliveryWorkspaceEntity) {
          return { find: findDeliveries };
        }
        if (entity === MessageCampaignWorkspaceEntity) {
          return { findOneBy: jest.fn().mockResolvedValue(null) };
        }
        throw new Error('Unexpected entity');
      }),
    };
    const lifecycleService = {
      resolveLiveSequence: jest.fn().mockResolvedValue(null),
    };

    const service = new CampaignSequenceReportService(
      workspaceOrmManager as never,
      lifecycleService as never,
    );

    await service.getActivity({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
      types: ['BOUNCED', 'FAILED', 'SKIPPED'],
    });

    expect(findEnrollments).toHaveBeenCalledTimes(1);
    const deliveryWhere = findDeliveries.mock.calls[0][0].where;

    expect(deliveryWhere).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rejectedAt: expect.anything() }),
        expect.objectContaining({ renderingFailedAt: expect.anything() }),
      ]),
    );
  });

  it('escapes ILIKE wildcards and orders matched persons deterministically', async () => {
    const executePersonRaw = jest.fn().mockResolvedValue([]);
    const workspaceOrmManager = {
      executeInWorkspaceContext: jest.fn((callback: () => unknown) =>
        callback(),
      ),
      getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) => {
        if (entity === PersonWorkspaceEntity) {
          return { executeRaw: executePersonRaw };
        }
        throw new Error('Unexpected entity');
      }),
    };
    const lifecycleService = {
      resolveLiveSequence: jest.fn().mockResolvedValue(null),
    };

    const service = new CampaignSequenceReportService(
      workspaceOrmManager as never,
      lifecycleService as never,
    );

    await service.getActivity({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
      search: '100%_a\\b',
    });

    const [sql, params] = executePersonRaw.mock.calls[0];

    expect(params.searchPattern).toBe('%100\\%\\_a\\\\b%');
    expect(sql.match(/ESCAPE '\\'/g)).toHaveLength(4);
    expect(sql).toContain('ORDER BY p."id" ASC');
  });
});
