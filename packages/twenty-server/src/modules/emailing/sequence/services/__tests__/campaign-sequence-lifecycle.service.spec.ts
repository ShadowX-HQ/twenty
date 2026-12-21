import { MessageCampaignStatus } from 'twenty-shared/types';
import { buildDefaultOneStepEmailSequence } from 'twenty-shared/utils';

import { CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';

const WORKSPACE_ID = '4e5a9c12-8b73-4f2e-9c41-6b2d8a1f3e01';
const CAMPAIGN_ID = '4e5a9c12-8b73-4f2e-9c41-6b2d8a1f3e02';
const KEPT_STEP_ID = '4e5a9c12-8b73-4f2e-9c41-6b2d8a1f3e10';
const REMOVED_STEP_ID = '4e5a9c12-8b73-4f2e-9c41-6b2d8a1f3e11';

describe('CampaignSequenceLifecycleService.saveSequence', () => {
  it('completes orphaned non-terminal enrollments when steps are removed from an active campaign', async () => {
    const lastFinishedAt = '2026-12-20T12:00:00.000Z';
    const campaign = {
      id: CAMPAIGN_ID,
      status: MessageCampaignStatus.ACTIVE,
      sequenceVersionNumber: 1,
    };
    const campaignRepository = {
      findOneBy: jest.fn().mockResolvedValue(campaign),
      findOneByOrFail: jest.fn().mockResolvedValue(campaign),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const enrollmentRepository = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'orphan-with-history',
          currentStepId: REMOVED_STEP_ID,
          stepHistory: [{ finishedAt: lastFinishedAt }],
        },
        {
          id: 'orphan-without-history',
          currentStepId: REMOVED_STEP_ID,
          stepHistory: [],
        },
        {
          id: 'still-valid',
          currentStepId: KEPT_STEP_ID,
          stepHistory: [],
        },
        {
          id: 'no-step',
          currentStepId: null,
          stepHistory: [],
        },
      ]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const pendingWakeUpService = {
      cancelMany: jest.fn().mockResolvedValue(undefined),
    };
    const executionService = {
      refreshCampaignProgress: jest.fn().mockResolvedValue(undefined),
    };
    const workspaceOrmManager = {
      executeInWorkspaceContext: jest.fn((callback: () => unknown) =>
        callback(),
      ),
      getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) => {
        if (entity === MessageCampaignWorkspaceEntity) {
          return campaignRepository;
        }
        if (entity === CampaignEnrollmentWorkspaceEntity) {
          return enrollmentRepository;
        }
        throw new Error('Unexpected entity');
      }),
    };
    const cacheLockService = {
      withLock: jest.fn((callback: () => unknown) => callback()),
    };

    const service = Object.assign(
      Object.create(CampaignSequenceLifecycleService.prototype),
      {
        workspaceOrmManager,
        pendingWakeUpService,
        executionService,
        cacheLockService,
        campaignVariableService: { assertKnownVariables: jest.fn() },
        syncCoreWorkflowFromSequence: jest.fn().mockResolvedValue(null),
      },
    ) as CampaignSequenceLifecycleService;

    const sequence = buildDefaultOneStepEmailSequence({
      fromAddress: 'sales@example.com',
      subject: 'Hello',
      bodyTemplate: 'Hello',
      stepId: KEPT_STEP_ID,
    });

    await service.saveSequence({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
      sequenceDefinition: sequence,
    });

    expect(pendingWakeUpService.cancelMany).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      ownerType: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
      ownerIds: ['orphan-with-history', 'orphan-without-history'],
    });
    expect(enrollmentRepository.update).toHaveBeenCalledTimes(2);
    expect(enrollmentRepository.update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: 'orphan-with-history',
        currentStepId: REMOVED_STEP_ID,
      }),
      expect.objectContaining({
        status: 'COMPLETED',
        currentStepId: null,
        currentStepPhase: null,
        nextExecutionAt: null,
        pausedPriorStatus: null,
        completedAt: new Date(lastFinishedAt),
      }),
    );
    expect(enrollmentRepository.update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: 'orphan-without-history',
        currentStepId: REMOVED_STEP_ID,
      }),
      expect.objectContaining({
        status: 'COMPLETED',
        currentStepId: null,
        completedAt: expect.any(Date),
      }),
    );
    expect(executionService.refreshCampaignProgress).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
    });
  });

  it('does nothing when no enrollments reference removed steps', async () => {
    const campaign = {
      id: CAMPAIGN_ID,
      status: MessageCampaignStatus.PAUSED,
      sequenceVersionNumber: 1,
    };
    const enrollmentRepository = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'valid',
          currentStepId: KEPT_STEP_ID,
          stepHistory: [],
        },
      ]),
      update: jest.fn(),
    };
    const pendingWakeUpService = { cancelMany: jest.fn() };
    const executionService = { refreshCampaignProgress: jest.fn() };
    const service = Object.assign(
      Object.create(CampaignSequenceLifecycleService.prototype),
      {
        workspaceOrmManager: {
          executeInWorkspaceContext: jest.fn((callback: () => unknown) =>
            callback(),
          ),
          getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) =>
            entity === MessageCampaignWorkspaceEntity
              ? {
                  findOneBy: jest.fn().mockResolvedValue(campaign),
                  findOneByOrFail: jest.fn().mockResolvedValue(campaign),
                  update: jest.fn().mockResolvedValue({ affected: 1 }),
                }
              : enrollmentRepository,
          ),
        },
        pendingWakeUpService,
        executionService,
        cacheLockService: {
          withLock: jest.fn((callback: () => unknown) => callback()),
        },
        campaignVariableService: { assertKnownVariables: jest.fn() },
        syncCoreWorkflowFromSequence: jest.fn().mockResolvedValue(null),
      },
    ) as CampaignSequenceLifecycleService;

    await service.saveSequence({
      workspaceId: WORKSPACE_ID,
      campaignId: CAMPAIGN_ID,
      sequenceDefinition: buildDefaultOneStepEmailSequence({
        fromAddress: 'sales@example.com',
        subject: 'Hello',
        bodyTemplate: 'Hello',
        stepId: KEPT_STEP_ID,
      }),
    });

    expect(pendingWakeUpService.cancelMany).not.toHaveBeenCalled();
    expect(enrollmentRepository.update).not.toHaveBeenCalled();
    expect(executionService.refreshCampaignProgress).not.toHaveBeenCalled();
  });
});
