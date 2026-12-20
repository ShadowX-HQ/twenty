import {
  type CampaignEnrollmentStatus,
  MessageCampaignStatus,
} from 'twenty-shared/types';
import {
  buildDefaultCampaignSendingSchedule,
  buildDefaultOneStepEmailSequence,
  isDefined,
} from 'twenty-shared/utils';
import { FindOperator } from 'typeorm';

import { CampaignEnrollmentStateService } from 'src/modules/emailing/sequence/services/campaign-enrollment-state.service';
import { CampaignSequenceExecutionService } from 'src/modules/emailing/sequence/services/campaign-sequence-execution.service';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';

type Row = Record<string, unknown>;

const matches = (row: Row, criteria: Row) =>
  Object.entries(criteria).every(([key, expected]) =>
    expected instanceof FindOperator
      ? (expected.value as unknown[]).includes(row[key])
      : row[key] === expected,
  );

const buildRepository = (rows: Row[]) => ({
  findOneBy: jest.fn(async (criteria: Row) => {
    const row = rows.find((candidate) => matches(candidate, criteria));

    return isDefined(row) ? { ...row } : null;
  }),
  find: jest.fn(async () => rows.map((row) => ({ ...row }))),
  existsBy: jest.fn(async (criteria: Row) =>
    rows.some((row) => matches(row, criteria)),
  ),
  update: jest.fn(async (criteria: Row | string, values: Row) => {
    const matched = rows.filter((row) =>
      matches(
        row,
        typeof criteria === 'string' ? { id: criteria } : (criteria as Row),
      ),
    );

    matched.forEach((row) => Object.assign(row, values));

    return { affected: matched.length };
  }),
});

const FIRST_STEP_ID = 'step-first';
const SECOND_STEP_ID = 'step-second';

const buildSequence = () => {
  const sequence = buildDefaultOneStepEmailSequence({
    fromAddress: 'sales@example.com',
    subject: 'Hello',
    bodyTemplate: 'Hello',
    stepId: FIRST_STEP_ID,
  });
  const [firstStep] = sequence.steps;

  return {
    ...sequence,
    steps: [
      { ...firstStep, nextStepIds: [SECOND_STEP_ID] },
      { ...firstStep, id: SECOND_STEP_ID, nextStepIds: [] },
    ],
  };
};

const setUp = (enrollmentOverrides: Row = {}) => {
  const enrollment: Row = {
    id: 'enrollment-id',
    campaignId: 'campaign-id',
    personId: 'person-id',
    status: 'ENROLLED' satisfies CampaignEnrollmentStatus,
    currentStepId: FIRST_STEP_ID,
    currentStepPhase: null,
    context: { stepThreads: {} },
    stepHistory: [],
    ...enrollmentOverrides,
  };
  const enrollmentRepository = buildRepository([enrollment]);
  const campaignRepository = buildRepository([
    {
      id: 'campaign-id',
      status: MessageCampaignStatus.ACTIVE,
      sequenceDefinition: buildSequence(),
      sendingSchedule: buildDefaultCampaignSendingSchedule('UTC'),
    },
  ]);
  const personRepository = buildRepository([{ id: 'person-id' }]);

  const workspaceOrmManager = {
    executeInWorkspaceContext: jest.fn((callback: () => unknown) => callback()),
    getRepositoryWithoutPermissionChecks: jest.fn((entity: unknown) => {
      if (entity === CampaignEnrollmentWorkspaceEntity) {
        return enrollmentRepository;
      }

      return entity === MessageCampaignWorkspaceEntity
        ? campaignRepository
        : personRepository;
    }),
  };
  const stepDispatchService = {
    resolveSenderKey: jest.fn().mockReturnValue('email_group:sales'),
    findSendDeferral: jest.fn().mockResolvedValue(null),
    dispatchSendEmailStep: jest
      .fn()
      .mockResolvedValue({ outcome: 'SENT', deliveryId: 'delivery-id' }),
  };
  const sendPacerService = {
    reserveSlot: jest.fn(async () => ({
      admitted: true,
      executeAt: new Date(),
    })),
  };
  const pendingWakeUpService = { arm: jest.fn(), cancel: jest.fn() };

  const service = new CampaignSequenceExecutionService(
    workspaceOrmManager as never,
    {
      withLock: jest.fn((callback: () => unknown) => callback()),
    } as never,
    pendingWakeUpService as never,
    { isWithinSendingWindow: jest.fn().mockReturnValue(true) } as never,
    sendPacerService as never,
    {} as never,
    stepDispatchService as never,
    {} as never,
    new CampaignEnrollmentStateService(workspaceOrmManager as never),
    { scheduleRefresh: jest.fn().mockResolvedValue(undefined) } as never,
    { queueAdvance: jest.fn() } as never,
  );

  return {
    enrollment,
    pendingWakeUpService,
    sendPacerService,
    stepDispatchService,
    advance: () =>
      service.advanceEnrollment({
        workspaceId: 'workspace-id',
        enrollmentId: 'enrollment-id',
      }),
  };
};

describe('CampaignSequenceExecutionService', () => {
  it('should complete a finished enrollment instead of restarting it', async () => {
    const { enrollment, stepDispatchService, advance } = setUp({
      status: 'ACTIVE',
      currentStepId: null,
    });

    await advance();

    expect(stepDispatchService.dispatchSendEmailStep).not.toHaveBeenCalled();
    expect(enrollment.status).toBe('COMPLETED');
  });

  it('should send every step and complete', async () => {
    const { enrollment, stepDispatchService, advance } = setUp();

    await advance();

    expect(stepDispatchService.dispatchSendEmailStep).toHaveBeenCalledTimes(2);
    expect(enrollment.status).toBe('COMPLETED');
  });

  it('should stay paused when paused during a send, keeping the progress', async () => {
    const { enrollment, stepDispatchService, advance } = setUp();

    stepDispatchService.dispatchSendEmailStep.mockImplementation(async () => {
      Object.assign(enrollment, {
        status: 'PAUSED',
        pausedPriorStatus: 'ACTIVE',
      });

      return { outcome: 'SENT', deliveryId: 'delivery-id' };
    });

    await advance();

    expect(stepDispatchService.dispatchSendEmailStep).toHaveBeenCalledTimes(1);
    expect(enrollment).toMatchObject({
      status: 'PAUSED',
      pausedPriorStatus: 'ACTIVE',
      currentStepId: SECOND_STEP_ID,
      currentStepPhase: null,
    });
    expect(enrollment.stepHistory).toHaveLength(1);
  });

  it('should not overwrite a reply exit that lands during a send', async () => {
    const { enrollment, stepDispatchService, advance } = setUp();

    stepDispatchService.dispatchSendEmailStep.mockImplementation(async () => {
      enrollment.status = 'EXITED_REPLIED';

      return { outcome: 'SENT', deliveryId: 'delivery-id' };
    });

    await advance();

    expect(stepDispatchService.dispatchSendEmailStep).toHaveBeenCalledTimes(1);
    expect(enrollment.status).toBe('EXITED_REPLIED');
    expect(enrollment.stepHistory).toHaveLength(1);
  });

  it('should wait, not complete, when sending is out of credits', async () => {
    const {
      enrollment,
      stepDispatchService,
      sendPacerService,
      pendingWakeUpService,
      advance,
    } = setUp();

    stepDispatchService.findSendDeferral.mockResolvedValue({
      retryAt: new Date(Date.now() + 60_000),
    });

    await advance();

    expect(sendPacerService.reserveSlot).not.toHaveBeenCalled();
    expect(stepDispatchService.dispatchSendEmailStep).not.toHaveBeenCalled();
    expect(pendingWakeUpService.arm).toHaveBeenCalledTimes(1);
    expect(enrollment).toMatchObject({
      status: 'WAITING_SEND_SLOT',
      currentStepId: FIRST_STEP_ID,
      context: { isHeldForCredits: true },
    });
  });

  it('should arm a SEND_SLOT_RETRY wake-up when paced without reserving the slot', async () => {
    const {
      enrollment,
      stepDispatchService,
      sendPacerService,
      pendingWakeUpService,
      advance,
    } = setUp();
    const retryAt = new Date(Date.now() + 600_000);

    sendPacerService.reserveSlot.mockResolvedValue({
      admitted: false,
      reason: 'PACED',
      retryAt,
    } as never);

    await advance();

    expect(stepDispatchService.dispatchSendEmailStep).not.toHaveBeenCalled();
    expect(sendPacerService.reserveSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-id',
        campaignId: 'campaign-id',
        isRetry: false,
      }),
    );
    expect(pendingWakeUpService.arm).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          campaignId: 'campaign-id',
          stepId: FIRST_STEP_ID,
          purpose: 'SEND_SLOT_RETRY',
        },
      }),
    );
    expect(enrollment).toMatchObject({
      status: 'WAITING_SEND_SLOT',
      currentStepId: FIRST_STEP_ID,
      nextExecutionAt: retryAt,
    });
  });
});
