import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';

import { msg } from '@lingui/core/macro';
import { isNonEmptyString } from '@sniptt/guards';
import {
  type CampaignEnrollmentMode,
  type CampaignEnrollmentStarter,
  type CampaignEnrollmentStatus,
  type CampaignExitConditions,
  type CampaignLaunchCheck,
  type CampaignOpenTrackingPolicy,
  type CampaignPacingConfig,
  type CampaignSendingSchedule,
  type CampaignSendingWindow,
  type CampaignSequenceDefinition,
  type CampaignStepMetrics,
  CommunicationChannelKind,
  EmailOperation,
  MessageCampaignStatus,
} from 'twenty-shared/types';
import {
  buildCampaignTriggerSettings,
  buildDefaultCampaignSendingSchedule,
  buildDefaultOneStepEmailSequence,
  convertCampaignSequenceToWorkflowVersionContent,
  convertLegacyDraftToOneStepSequence,
  convertWorkflowVersionToCampaignSequence,
  findUnsupportedCampaignWorkflowSteps,
  isDefined,
  type WorkflowStepLike,
  type WorkflowTriggerLike,
  validateCampaignSendingSchedule,
  validateCampaignSequence,
} from 'twenty-shared/utils';
import { WorkflowActionType } from 'twenty-shared/workflow';
import chunk from 'lodash.chunk';
import { In } from 'typeorm';
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';

import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { UserWorkspaceService } from 'src/engine/core-modules/user-workspace/user-workspace.service';
import { WorkflowVersionStatus as CoreWorkflowVersionStatus } from 'src/engine/core-modules/workflow/entities/workflow-version.entity';
import { CoreWorkflowListService } from 'src/engine/core-modules/workflow/services/core-workflow-list.service';
import { CoreWorkflowMutationWorkspaceService } from 'src/engine/core-modules/workflow/services/core-workflow-mutation.workspace-service';
import { CoreWorkflowVersionMutationWorkspaceService } from 'src/engine/core-modules/workflow/services/core-workflow-version-mutation.workspace-service';
import { CoreWorkflowVersionWriteService } from 'src/engine/core-modules/workflow/services/core-workflow-version-write.service';
import { type WorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';
import { CustomException } from 'src/utils/custom-exception';
import { type WorkflowTrigger } from 'src/modules/workflow/workflow-trigger/types/workflow-trigger.type';

import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';
import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import {
  EmailingDomainException,
  EmailingDomainExceptionCode,
} from 'src/engine/core-modules/emailing-domain/exceptions/emailing-domain.exception';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { PendingWakeUpService } from 'src/engine/core-modules/pending-wake-up/services/pending-wake-up.service';
import { CommunicationRotationGroupMetadataService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation-group-metadata.service';
import { ConnectedAccountMetadataService } from 'src/engine/metadata-modules/connected-account/connected-account-metadata.service';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import {
  CAMPAIGN_ENROLLMENT_ID_NAMESPACE,
  CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
  MATERIALIZE_CAMPAIGN_ENROLLMENTS_JOB,
  NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES,
  RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES,
} from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignEnrollmentQueueService } from 'src/modules/emailing/sequence/services/campaign-enrollment-queue.service';
import { CampaignSequenceExecutionService } from 'src/modules/emailing/sequence/services/campaign-sequence-execution.service';
import { CampaignStepDispatchService } from 'src/modules/emailing/sequence/services/campaign-step-dispatch.service';
import { CampaignWorkflowActionService } from 'src/modules/emailing/sequence/services/campaign-workflow-action.service';
import { type MaterializeCampaignEnrollmentsJobData } from 'src/modules/emailing/sequence/types/advance-campaign-enrollment-job-data.type';
import { normalizeCampaignSequenceForSave } from 'src/modules/emailing/sequence/utils/normalize-campaign-sequence-for-save.util';
import { CampaignVariableService } from 'src/modules/emailing/services/campaign-variable.service';
import { CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';
import { MessageListMemberWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-list-member.workspace-entity';
import { MessageListWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-list.workspace-entity';
import { WorkflowVersionValidationWorkspaceService } from 'src/modules/workflow/workflow-builder/workflow-validation/workflow-version-validation.workspace-service';
import { assertFormStepIsValid } from 'src/modules/workflow/workflow-trigger/utils/assert-form-step-is-valid.util';
import { assertWaitForEventStepIsValid } from 'src/modules/workflow/workflow-trigger/utils/assert-wait-for-event-step-is-valid.util';
import { WorkspaceMemberWorkspaceEntity } from 'src/modules/workspace-member/standard-objects/workspace-member.workspace-entity';

export type CampaignSendingSchedulePatch = {
  timezone?: string;
  windows?: CampaignSendingWindow[];
  pacing?: Partial<CampaignPacingConfig>;
  exitConditions?: Partial<CampaignExitConditions>;
  openTrackingPolicy?: Partial<CampaignOpenTrackingPolicy>;
};

const mergeCampaignSendingSchedule = (
  base: CampaignSendingSchedule,
  patch: CampaignSendingSchedulePatch,
): CampaignSendingSchedule => ({
  timezone: patch.timezone ?? base.timezone,
  windows: patch.windows ?? base.windows,
  pacing: {
    ...base.pacing,
    ...(isDefined(patch.pacing) ? patch.pacing : {}),
  },
  exitConditions: {
    ...base.exitConditions,
    ...(isDefined(patch.exitConditions) ? patch.exitConditions : {}),
  },
  openTrackingPolicy: {
    ...base.openTrackingPolicy,
    ...(isDefined(patch.openTrackingPolicy) ? patch.openTrackingPolicy : {}),
  },
});

const ENROLLMENT_INSERT_CHUNK_SIZE = 500;

const buildCampaignNotReadyException = (reason: string) =>
  new EmailingDomainException(
    reason,
    EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
    { userFriendlyMessage: msg`This campaign is not ready: ${reason}` },
  );

@Injectable()
export class CampaignSequenceLifecycleService {
  private readonly logger = new Logger(CampaignSequenceLifecycleService.name);

  constructor(
    private readonly applicationService: ApplicationService,
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly pendingWakeUpService: PendingWakeUpService,
    private readonly executionService: CampaignSequenceExecutionService,
    private readonly cacheLockService: CacheLockService,
    private readonly stepDispatchService: CampaignStepDispatchService,
    private readonly workflowActionService: CampaignWorkflowActionService,
    private readonly workflowVersionValidationWorkspaceService: WorkflowVersionValidationWorkspaceService,
    private readonly userWorkspaceService: UserWorkspaceService,
    @Inject(forwardRef(() => CoreWorkflowVersionMutationWorkspaceService))
    private readonly coreWorkflowVersionMutationWorkspaceService: CoreWorkflowVersionMutationWorkspaceService,
    @Inject(forwardRef(() => CoreWorkflowVersionWriteService))
    private readonly coreWorkflowVersionWriteService: CoreWorkflowVersionWriteService,
    @Inject(forwardRef(() => CoreWorkflowMutationWorkspaceService))
    private readonly coreWorkflowMutationWorkspaceService: CoreWorkflowMutationWorkspaceService,
    @Inject(forwardRef(() => CoreWorkflowListService))
    private readonly coreWorkflowListService: CoreWorkflowListService,
    @InjectMessageQueue(MessageQueue.campaignQueue)
    private readonly campaignQueueService: MessageQueueService,
    private readonly enrollmentQueueService: CampaignEnrollmentQueueService,
    private readonly campaignVariableService: CampaignVariableService,
    private readonly connectedAccountMetadataService: ConnectedAccountMetadataService,
    @Optional()
    private readonly rotationGroupMetadataService?: CommunicationRotationGroupMetadataService,
  ) {}

  // A step may only send from a mailbox the caller could pick themselves: a
  // workspace-scoped account or one of their own personal accounts.
  async assertConnectedAccountsUsableByCallerOrThrow({
    workspaceId,
    userWorkspaceId,
    connectedAccountIds,
  }: {
    workspaceId: string;
    userWorkspaceId: string | undefined;
    connectedAccountIds: string[];
  }): Promise<void> {
    if (connectedAccountIds.length === 0) {
      return;
    }

    const usableMailboxes =
      await this.connectedAccountMetadataService.findMailboxesUsableByCaller({
        workspaceId,
        userWorkspaceId,
        operation: EmailOperation.SEND,
      });
    const usableIds = new Set(usableMailboxes.map((mailbox) => mailbox.id));

    if (connectedAccountIds.some((id) => !usableIds.has(id))) {
      throw new EmailingDomainException(
        'Campaign step sends from a connected account the caller cannot use',
        EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
        {
          userFriendlyMessage: msg`You can only send from workspace mailboxes or your own connected accounts.`,
        },
      );
    }
  }

  private async assertSequenceSendersUsableByCallerOrThrow({
    workspaceId,
    userWorkspaceId,
    sequence,
  }: {
    workspaceId: string;
    userWorkspaceId: string | undefined;
    sequence: CampaignSequenceDefinition;
  }): Promise<void> {
    const connectedAccountIds = sequence.steps.flatMap((step) =>
      step.type === 'SEND_EMAIL' &&
      step.settings.senderType === 'CONNECTED_ACCOUNT' &&
      !isNonEmptyString(step.settings.rotationGroupId) &&
      isNonEmptyString(step.settings.connectedAccountId)
        ? [step.settings.connectedAccountId]
        : [],
    );

    await this.assertConnectedAccountsUsableByCallerOrThrow({
      workspaceId,
      userWorkspaceId,
      connectedAccountIds: [...new Set(connectedAccountIds)],
    });
  }

  async ensureCampaignWorkflow(params: {
    workspaceId: string;
    authContext: WorkspaceAuthContext | undefined;
    campaignId: string;
  }): Promise<{
    coreWorkflowId: string;
    coreWorkflowVersionId: string;
  }> {
    return this.cacheLockService.withLock(
      () => this.ensureCampaignWorkflowLocked(params),
      `campaign-workflow:${params.workspaceId}:${params.campaignId}`,
      { ms: 200, maxRetries: 50 },
    );
  }

  private async ensureCampaignWorkflowLocked({
    workspaceId,
    authContext,
    campaignId,
  }: {
    workspaceId: string;
    authContext: WorkspaceAuthContext | undefined;
    campaignId: string;
  }): Promise<{
    coreWorkflowId: string;
    coreWorkflowVersionId: string;
  }> {
    const systemAuthContext = buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const campaignRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageCampaignWorkspaceEntity,
        );

      const campaign = await campaignRepo.findOneBy({ id: campaignId });

      if (!isDefined(campaign)) {
        throw new EmailingDomainException(
          `Campaign ${campaignId} not found`,
          EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
        );
      }

      if (isDefined(campaign.coreWorkflowId)) {
        const [existing] =
          await this.coreWorkflowListService.findManyWithCurrentVersions({
            workspaceId,
            coreWorkflowIds: [campaign.coreWorkflowId],
            callerApplication: undefined,
          });

        if (isDefined(existing?.currentVersion?.id)) {
          const trigger = existing.currentVersion.trigger as {
            settings?: { availability?: { type?: string } };
          } | null;

          // Early campaign workflows had no record trigger, so no contact variables.
          if (trigger?.settings?.availability?.type === 'GLOBAL') {
            await this.coreWorkflowVersionMutationWorkspaceService.updateTrigger(
              {
                workspaceId,
                coreWorkflowVersionId: existing.currentVersion.id,
                trigger: {
                  ...trigger,
                  settings: buildCampaignTriggerSettings(),
                } as unknown as WorkflowTrigger,
              },
            );
          }

          return {
            coreWorkflowId: campaign.coreWorkflowId,
            coreWorkflowVersionId: existing.currentVersion.id,
          };
        }
      }

      const initialSequence =
        campaign.sequenceDefinition ??
        convertLegacyDraftToOneStepSequence({
          fromAddress: campaign.fromAddress?.primaryEmail ?? null,
          subject: campaign.subject ?? '',
          bodyTemplate: campaign.bodyTemplate ?? '',
          unsubscribeTopicId: campaign.unsubscribeTopicId ?? null,
        });

      const { trigger, steps } =
        convertCampaignSequenceToWorkflowVersionContent({
          sequence: initialSequence,
          triggerName: 'Campaign Audience',
        });

      const created =
        await this.coreWorkflowMutationWorkspaceService.createSystemWorkflowWithInitialContent(
          {
            workspaceId,
            authContext,
            name: campaign.name?.trim() || 'Campaign Sequence',
            trigger: trigger as unknown as WorkflowTrigger,
            steps: steps as unknown as WorkflowAction[],
          },
        );

      await campaignRepo.update(campaign.id, {
        coreWorkflowId: created.coreWorkflow.id,
        sequenceDefinition: initialSequence,
        sendingSchedule:
          campaign.sendingSchedule ??
          buildDefaultCampaignSendingSchedule('UTC'),
      });

      return {
        coreWorkflowId: created.coreWorkflow.id,
        coreWorkflowVersionId: created.coreWorkflowVersionId,
      };
    }, systemAuthContext);
  }

  async resolveLiveSequence({
    workspaceId,
    campaign,
  }: {
    workspaceId: string;
    campaign: Pick<
      MessageCampaignWorkspaceEntity,
      | 'status'
      | 'coreWorkflowId'
      | 'sequenceDefinition'
      | 'publishedSequenceDefinition'
    >;
  }): Promise<CampaignSequenceDefinition | null> {
    const isEditable =
      campaign.status === MessageCampaignStatus.DRAFT ||
      campaign.status === MessageCampaignStatus.PAUSED;

    if (!isEditable && isDefined(campaign.publishedSequenceDefinition)) {
      return campaign.publishedSequenceDefinition;
    }

    if (isDefined(campaign.coreWorkflowId)) {
      const [workflowWithVersion] =
        await this.coreWorkflowListService.findManyWithCurrentVersions({
          workspaceId,
          coreWorkflowIds: [campaign.coreWorkflowId],
          callerApplication: undefined,
        });

      if (isDefined(workflowWithVersion?.currentVersion)) {
        return convertWorkflowVersionToCampaignSequence({
          trigger: workflowWithVersion.currentVersion
            .trigger as WorkflowTriggerLike | null,
          steps: (workflowWithVersion.currentVersion.steps ??
            []) as WorkflowStepLike[],
        });
      }
    }

    return (
      campaign.publishedSequenceDefinition ??
      campaign.sequenceDefinition ??
      null
    );
  }

  private async syncCoreWorkflowFromSequence({
    workspaceId,
    authContext,
    campaign,
    campaignName,
    sequence,
  }: {
    workspaceId: string;
    authContext: WorkspaceAuthContext | undefined;
    campaign: Pick<MessageCampaignWorkspaceEntity, 'coreWorkflowId' | 'name'>;
    campaignName?: string;
    sequence: CampaignSequenceDefinition;
  }): Promise<{
    coreWorkflowId: string;
    coreWorkflowVersionId: string;
  }> {
    const { trigger, steps } = convertCampaignSequenceToWorkflowVersionContent({
      sequence,
      triggerName: 'Campaign Audience',
    });

    if (isDefined(campaign.coreWorkflowId)) {
      const [existing] =
        await this.coreWorkflowListService.findManyWithCurrentVersions({
          workspaceId,
          coreWorkflowIds: [campaign.coreWorkflowId],
          callerApplication: undefined,
        });

      if (isDefined(existing?.currentVersion?.id)) {
        if (
          existing.currentVersion.status !== CoreWorkflowVersionStatus.DRAFT
        ) {
          throw buildCampaignNotReadyException(
            `Campaign workflow version ${existing.currentVersion.id} is ${existing.currentVersion.status} and cannot be edited`,
          );
        }

        const { coreWorkflowVersion } =
          await this.coreWorkflowVersionWriteService.getValidatedDraftCoreWorkflowVersion(
            {
              workspaceId,
              coreWorkflowVersionId: existing.currentVersion.id,
            },
          );

        await this.coreWorkflowVersionWriteService.writeContent({
          workspaceId,
          coreWorkflowVersionId: existing.currentVersion.id,
          expectedVersion: coreWorkflowVersion,
          trigger: trigger as unknown as WorkflowTrigger,
          steps: steps as unknown as WorkflowAction[],
        });

        return {
          coreWorkflowId: campaign.coreWorkflowId,
          coreWorkflowVersionId: existing.currentVersion.id,
        };
      }
    }

    const created =
      await this.coreWorkflowMutationWorkspaceService.createSystemWorkflowWithInitialContent(
        {
          workspaceId,
          authContext,
          name:
            campaignName?.trim() ||
            campaign.name?.trim() ||
            'Campaign Sequence',
          trigger: trigger as unknown as WorkflowTrigger,
          steps: steps as unknown as WorkflowAction[],
        },
      );

    return {
      coreWorkflowId: created.coreWorkflow.id,
      coreWorkflowVersionId: created.coreWorkflowVersionId,
    };
  }

  private async assertRotationGroupsCompatibleOrThrow({
    workspaceId,
    sequence,
  }: {
    workspaceId: string;
    sequence: CampaignSequenceDefinition;
  }): Promise<void> {
    if (!isDefined(this.rotationGroupMetadataService)) {
      return;
    }

    for (const step of sequence.steps) {
      if (
        step.type === 'SEND_EMAIL' &&
        (step.settings.senderType === 'ROTATION_GROUP' ||
          isDefined(step.settings.rotationGroupId)) &&
        isDefined(step.settings.rotationGroupId)
      ) {
        const group = await this.rotationGroupMetadataService.findGroupById({
          workspaceId,
          id: step.settings.rotationGroupId,
        });

        if (group.channelKind !== CommunicationChannelKind.EMAIL) {
          throw buildCampaignNotReadyException(
            `Step "${step.name}" references rotation group "${group.name}" (${group.channelKind}), which is not an EMAIL rotation group`,
          );
        }
      } else if (
        (step.type === 'SEND_LINKEDIN_CONNECTION' ||
          step.type === 'SEND_LINKEDIN_DM') &&
        isDefined(step.settings.rotationGroupId)
      ) {
        const group = await this.rotationGroupMetadataService.findGroupById({
          workspaceId,
          id: step.settings.rotationGroupId,
        });

        if (group.channelKind !== CommunicationChannelKind.LINKEDIN) {
          throw buildCampaignNotReadyException(
            `Step "${step.name}" references rotation group "${group.name}" (${group.channelKind}), which is not a LINKEDIN rotation group`,
          );
        }
      }
    }
  }

  async saveSequence({
    workspaceId,
    authContext,
    campaignId,
    sequenceDefinition,
    sendingSchedule,
  }: {
    workspaceId: string;
    authContext?: WorkspaceAuthContext;
    campaignId: string;
    sequenceDefinition?: CampaignSequenceDefinition | null;
    sendingSchedule?: CampaignSendingSchedule | null;
  }): Promise<MessageCampaignWorkspaceEntity> {
    let normalizedSequence: CampaignSequenceDefinition | undefined;

    if (isDefined(sequenceDefinition)) {
      const normalized = normalizeCampaignSequenceForSave(sequenceDefinition);

      normalizedSequence = normalized.sequence;

      const sequenceIssues = validateCampaignSequence({
        sequence: normalizedSequence,
        requireExecutableSteps: false,
      });

      if (sequenceIssues.length > 0) {
        throw buildCampaignNotReadyException(
          sequenceIssues.map((issue) => issue.message).join('; '),
        );
      }

      if (normalized.variablesUsed.length > 0) {
        await this.campaignVariableService.assertKnownVariables(
          workspaceId,
          normalized.variablesUsed,
        );
      }

      await this.assertRotationGroupsCompatibleOrThrow({
        workspaceId,
        sequence: normalizedSequence,
      });

      if (isDefined(authContext)) {
        await this.assertSequenceSendersUsableByCallerOrThrow({
          workspaceId,
          userWorkspaceId:
            'userWorkspaceId' in authContext
              ? authContext.userWorkspaceId
              : undefined,
          sequence: normalizedSequence,
        });
      }
    }

    if (isDefined(sendingSchedule)) {
      const scheduleIssues = validateCampaignSendingSchedule(sendingSchedule);

      if (scheduleIssues.length > 0) {
        throw buildCampaignNotReadyException(
          scheduleIssues.map((issue) => issue.message).join('; '),
        );
      }
    }

    const systemAuthContext = buildSystemAuthContext(workspaceId);

    return this.cacheLockService.withLock(
      () =>
        this.workspaceOrmManager.executeInWorkspaceContext(async () => {
          const campaignRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              MessageCampaignWorkspaceEntity,
            );

          const campaign = await campaignRepo.findOneBy({ id: campaignId });

          if (!isDefined(campaign)) {
            throw new EmailingDomainException(
              `Campaign ${campaignId} not found`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
            );
          }

          const isActiveOrPaused =
            campaign.status === MessageCampaignStatus.ACTIVE ||
            campaign.status === MessageCampaignStatus.PAUSED;

          const nextVersion = isActiveOrPaused
            ? (campaign.sequenceVersionNumber ?? 1) + 1
            : (campaign.sequenceVersionNumber ?? 1);

          const workflowRef = isDefined(normalizedSequence)
            ? await this.syncCoreWorkflowFromSequence({
                workspaceId,
                authContext,
                campaign,
                sequence: normalizedSequence,
              })
            : null;

          await campaignRepo.update(campaign.id, {
            ...(isDefined(workflowRef)
              ? { coreWorkflowId: workflowRef.coreWorkflowId }
              : {}),
            ...(isDefined(normalizedSequence)
              ? { sequenceDefinition: normalizedSequence }
              : {}),
            ...(isActiveOrPaused && isDefined(normalizedSequence)
              ? {
                  publishedSequenceDefinition: normalizedSequence,
                  sequenceVersionNumber: nextVersion,
                }
              : {}),
            ...(isDefined(sendingSchedule) ? { sendingSchedule } : {}),
          });

          if (isActiveOrPaused && isDefined(normalizedSequence)) {
            await this.reconcileOrphanedEnrollments({
              workspaceId,
              campaignId: campaign.id,
              sequence: normalizedSequence,
            });
          }

          const updated = await campaignRepo.findOneByOrFail({
            id: campaign.id,
          });

          return updated;
        }, systemAuthContext),
      `campaign-workflow:${workspaceId}:${campaignId}`,
      { ms: 200, maxRetries: 50 },
    );
  }

  async createOrUpdateSequenceCampaign({
    workspaceId,
    authContext,
    campaignId,
    name,
    listId,
    sendingSchedule,
    sequenceDefinition,
  }: {
    workspaceId: string;
    authContext: WorkspaceAuthContext;
    campaignId?: string;
    name?: string;
    listId?: string | null;
    sendingSchedule?: CampaignSendingSchedulePatch;
    sequenceDefinition?: CampaignSequenceDefinition;
  }): Promise<{
    campaignId: string;
    name: string;
    status: MessageCampaignStatus;
    listId: string | null;
    coreWorkflowId: string;
    coreWorkflowVersionId: string;
    created: boolean;
    stepCount: number;
    variablesUsed: string[];
    sendingSchedule: CampaignSendingSchedule;
    sequenceDefinition: CampaignSequenceDefinition;
    launchCheck: CampaignLaunchCheck;
  }> {
    let normalizedSequence: CampaignSequenceDefinition | undefined;
    let variablesUsed: string[] = [];

    if (isDefined(sequenceDefinition)) {
      const normalized = normalizeCampaignSequenceForSave(sequenceDefinition);

      normalizedSequence = normalized.sequence;
      variablesUsed = normalized.variablesUsed;

      const sequenceIssues = validateCampaignSequence({
        sequence: normalizedSequence,
        requireExecutableSteps: false,
      });

      if (sequenceIssues.length > 0) {
        throw buildCampaignNotReadyException(
          sequenceIssues.map((issue) => issue.message).join('; '),
        );
      }

      if (variablesUsed.length > 0) {
        await this.campaignVariableService.assertKnownVariables(
          workspaceId,
          variablesUsed,
        );
      }

      await this.assertRotationGroupsCompatibleOrThrow({
        workspaceId,
        sequence: normalizedSequence,
      });

      if (isDefined(authContext)) {
        await this.assertSequenceSendersUsableByCallerOrThrow({
          workspaceId,
          userWorkspaceId:
            'userWorkspaceId' in authContext
              ? authContext.userWorkspaceId
              : undefined,
          sequence: normalizedSequence,
        });
      }
    }

    const persistCampaign = () =>
      this.workspaceOrmManager.executeInWorkspaceContext(async () => {
        if (isDefined(listId)) {
          const listRepo = await this.workspaceOrmManager.getRepository(
            MessageListWorkspaceEntity,
          );
          const list = await listRepo.findOneBy({ id: listId });

          if (!isDefined(list)) {
            throw buildCampaignNotReadyException(
              `Audience list ${listId} not found`,
            );
          }
        }

        const campaignRepo = await this.workspaceOrmManager.getRepository(
          MessageCampaignWorkspaceEntity,
        );

        if (!isDefined(campaignId)) {
          const createdCampaignId = uuidv4();
          const trimmedName = name?.trim();
          const campaignName = isNonEmptyString(trimmedName)
            ? trimmedName
            : 'Untitled campaign';
          const initialSequence =
            normalizedSequence ?? buildDefaultOneStepEmailSequence();
          const initialSchedule = isDefined(sendingSchedule)
            ? mergeCampaignSendingSchedule(
                buildDefaultCampaignSendingSchedule('UTC'),
                sendingSchedule,
              )
            : buildDefaultCampaignSendingSchedule('UTC');

          const scheduleIssues =
            validateCampaignSendingSchedule(initialSchedule);

          if (scheduleIssues.length > 0) {
            throw buildCampaignNotReadyException(
              scheduleIssues.map((issue) => issue.message).join('; '),
            );
          }

          const workflowRef = await this.syncCoreWorkflowFromSequence({
            workspaceId,
            authContext,
            campaign: { coreWorkflowId: null, name: campaignName },
            campaignName,
            sequence: initialSequence,
          });

          await campaignRepo.insert({
            id: createdCampaignId,
            name: campaignName,
            status: MessageCampaignStatus.DRAFT,
            listId: listId ?? null,
            coreWorkflowId: workflowRef.coreWorkflowId,
            sequenceDefinition: initialSequence,
            sendingSchedule: initialSchedule,
            sequenceVersionNumber: 1,
          });

          return {
            campaignId: createdCampaignId,
            name: campaignName,
            status: MessageCampaignStatus.DRAFT,
            listId: listId ?? null,
            coreWorkflowId: workflowRef.coreWorkflowId,
            coreWorkflowVersionId: workflowRef.coreWorkflowVersionId,
            created: true,
            sendingSchedule: initialSchedule,
            sequenceDefinition: initialSequence,
          };
        }

        const existing = await campaignRepo.findOneBy({ id: campaignId });

        if (!isDefined(existing)) {
          throw new EmailingDomainException(
            `Campaign ${campaignId} not found`,
            EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
          );
        }

        if (
          existing.status !== MessageCampaignStatus.DRAFT &&
          existing.status !== MessageCampaignStatus.PAUSED
        ) {
          throw new EmailingDomainException(
            `Campaign ${campaignId} is ${existing.status}; only DRAFT or PAUSED sequence campaigns can be edited`,
            EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
          );
        }

        const trimmedName = name?.trim();
        const nextName = isNonEmptyString(trimmedName)
          ? trimmedName
          : existing.name;
        const nextListId = listId !== undefined ? listId : existing.listId;
        const baseSchedule =
          existing.sendingSchedule ??
          buildDefaultCampaignSendingSchedule('UTC');
        const nextSchedule = isDefined(sendingSchedule)
          ? mergeCampaignSendingSchedule(baseSchedule, sendingSchedule)
          : baseSchedule;

        if (isDefined(sendingSchedule)) {
          const scheduleIssues = validateCampaignSendingSchedule(nextSchedule);

          if (scheduleIssues.length > 0) {
            throw buildCampaignNotReadyException(
              scheduleIssues.map((issue) => issue.message).join('; '),
            );
          }
        }

        let workflowRef: {
          coreWorkflowId: string;
          coreWorkflowVersionId: string;
        };
        let finalSequence: CampaignSequenceDefinition;

        if (isDefined(normalizedSequence)) {
          finalSequence = normalizedSequence;
          workflowRef = await this.syncCoreWorkflowFromSequence({
            workspaceId,
            authContext,
            campaign: existing,
            campaignName: nextName,
            sequence: normalizedSequence,
          });
        } else {
          workflowRef = await this.ensureCampaignWorkflowLocked({
            workspaceId,
            authContext,
            campaignId: existing.id,
          });
          const refreshed = await campaignRepo.findOneByOrFail({
            id: existing.id,
          });
          finalSequence =
            (await this.resolveLiveSequence({
              workspaceId,
              campaign: refreshed,
            })) ?? buildDefaultOneStepEmailSequence();
        }

        const isPaused = existing.status === MessageCampaignStatus.PAUSED;
        const nextVersion =
          isPaused && isDefined(normalizedSequence)
            ? (existing.sequenceVersionNumber ?? 1) + 1
            : (existing.sequenceVersionNumber ?? 1);

        await campaignRepo.update(existing.id, {
          name: nextName,
          listId: nextListId,
          coreWorkflowId: workflowRef.coreWorkflowId,
          sendingSchedule: nextSchedule,
          ...(isDefined(normalizedSequence)
            ? { sequenceDefinition: normalizedSequence }
            : {}),
          ...(isPaused && isDefined(normalizedSequence)
            ? {
                publishedSequenceDefinition: normalizedSequence,
                sequenceVersionNumber: nextVersion,
              }
            : {}),
        });

        if (isPaused && isDefined(normalizedSequence)) {
          await this.reconcileOrphanedEnrollments({
            workspaceId,
            campaignId: existing.id,
            sequence: normalizedSequence,
          });
        }

        return {
          campaignId: existing.id,
          name: nextName,
          status: existing.status as MessageCampaignStatus,
          listId: nextListId ?? null,
          coreWorkflowId: workflowRef.coreWorkflowId,
          coreWorkflowVersionId: workflowRef.coreWorkflowVersionId,
          created: false,
          sendingSchedule: nextSchedule,
          sequenceDefinition: finalSequence,
        };
      }, authContext);

    const saved = isDefined(campaignId)
      ? await this.cacheLockService.withLock(
          persistCampaign,
          `campaign-workflow:${workspaceId}:${campaignId}`,
          { ms: 200, maxRetries: 50 },
        )
      : await persistCampaign();

    const launchCheck = await this.getLaunchCheck({
      workspaceId,
      campaignId: saved.campaignId,
    });

    return {
      ...saved,
      stepCount: saved.sequenceDefinition.steps.length,
      variablesUsed,
      launchCheck,
    };
  }

  async getSequenceCampaignDetails({
    workspaceId,
    authContext,
    campaignId,
  }: {
    workspaceId: string;
    authContext?: WorkspaceAuthContext;
    campaignId: string;
  }): Promise<{
    id: string;
    name: string;
    status: MessageCampaignStatus;
    listId: string | null;
    listName: string | null;
    coreWorkflowId: string | null;
    sendingSchedule: CampaignSendingSchedule | null;
    sequenceDefinition: CampaignSequenceDefinition | null;
    launchCheck: CampaignLaunchCheck;
  }> {
    const effectiveAuthContext =
      authContext ?? buildSystemAuthContext(workspaceId);

    const details = await this.workspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const campaignRepo = isDefined(authContext)
          ? await this.workspaceOrmManager.getRepository(
              MessageCampaignWorkspaceEntity,
            )
          : this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              MessageCampaignWorkspaceEntity,
            );
        const campaign = await campaignRepo.findOne({
          where: { id: campaignId },
          relations: { list: true },
        });

        if (!isDefined(campaign)) {
          throw new EmailingDomainException(
            `Campaign ${campaignId} not found`,
            EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
          );
        }

        const sequenceDefinition = await this.resolveLiveSequence({
          workspaceId,
          campaign,
        });

        return {
          id: campaign.id,
          name: campaign.name,
          status: campaign.status as MessageCampaignStatus,
          listId: campaign.listId ?? null,
          listName: campaign.list?.name ?? null,
          coreWorkflowId: campaign.coreWorkflowId ?? null,
          sendingSchedule: campaign.sendingSchedule ?? null,
          sequenceDefinition,
        };
      },
      effectiveAuthContext,
    );

    const launchCheck = await this.getLaunchCheck({
      workspaceId,
      campaignId,
    });

    return {
      ...details,
      launchCheck,
    };
  }

  private async compileSequenceOrThrow({
    workspaceId,
    campaign,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
  }): Promise<CampaignSequenceDefinition> {
    let sequence: CampaignSequenceDefinition | null =
      campaign.sequenceDefinition;

    if (isDefined(campaign.coreWorkflowId)) {
      const [workflowWithVersion] =
        await this.coreWorkflowListService.findManyWithCurrentVersions({
          workspaceId,
          coreWorkflowIds: [campaign.coreWorkflowId],
          callerApplication: undefined,
        });

      if (isDefined(workflowWithVersion?.currentVersion)) {
        const trigger = workflowWithVersion.currentVersion
          .trigger as WorkflowTriggerLike | null;
        const versionSteps = (workflowWithVersion.currentVersion.steps ??
          []) as WorkflowStepLike[];
        const unsupported = findUnsupportedCampaignWorkflowSteps(versionSteps);

        if (unsupported.length > 0) {
          throw buildCampaignNotReadyException(
            `Unsupported campaign workflow step(s): ${unsupported
              .map((step) => `${step.name} (${step.type})`)
              .join(', ')}`,
          );
        }

        if ((trigger?.nextStepIds?.length ?? 0) > 1) {
          throw buildCampaignNotReadyException(
            'A campaign must start with a single step',
          );
        }

        sequence = convertWorkflowVersionToCampaignSequence({
          trigger,
          steps: versionSteps,
        });
      }
    }

    if (!isDefined(sequence)) {
      throw buildCampaignNotReadyException('Sequence definition is empty');
    }

    const sequenceIssues = validateCampaignSequence({
      sequence,
      requireExecutableSteps: true,
    });

    if (sequenceIssues.length > 0) {
      throw buildCampaignNotReadyException(
        sequenceIssues.map((issue) => issue.message).join('; '),
      );
    }

    await this.assertActionStepsAreConfigured({ workspaceId, sequence });

    const senderIssue =
      await this.stepDispatchService.findEmailGroupSenderIssue({
        workspaceId,
        sequence,
      });

    if (isDefined(senderIssue)) {
      throw buildCampaignNotReadyException(senderIssue);
    }

    return sequence;
  }

  private async assertActionStepsAreConfigured({
    workspaceId,
    sequence,
  }: {
    workspaceId: string;
    sequence: CampaignSequenceDefinition;
  }): Promise<void> {
    const actionGroups = sequence.steps.flatMap((step) =>
      step.type === 'WORKFLOW_ACTION'
        ? [step.settings.actionSteps as unknown as WorkflowAction[]]
        : [],
    );

    if (actionGroups.length === 0) {
      return;
    }

    // The campaign graph is not a valid workflow, so the actions are checked as a chain.
    const steps = actionGroups.flatMap(([action, ...loopBody], index) => {
      const nextAction = actionGroups[index + 1]?.[0];

      return [
        { ...action, nextStepIds: nextAction ? [nextAction.id] : [] },
        ...loopBody,
      ];
    });

    for (const step of steps) {
      if (step.type === WorkflowActionType.FORM) {
        assertFormStepIsValid(step.settings);
      }

      if (step.type === WorkflowActionType.WAIT_FOR_EVENT) {
        assertWaitForEventStepIsValid(step.settings);
      }
    }

    const { workspaceCustomFlatApplication } =
      await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
        { workspaceId },
      );

    await this.workflowVersionValidationWorkspaceService.assertWorkflowVersionIsActivableOrThrow(
      {
        workspaceId,
        // campaign system workflows are created under the workspace custom application
        applicationId: workspaceCustomFlatApplication.id,
        trigger: {
          name: 'Campaign Audience',
          type: 'MANUAL',
          settings: buildCampaignTriggerSettings(),
          nextStepIds: [steps[0].id],
        } as unknown as WorkflowTrigger,
        steps,
      },
    );
  }

  private async findStarter({
    workspaceId,
    userWorkspaceId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<CampaignEnrollmentStarter | null> {
    const userWorkspace =
      await this.userWorkspaceService.findById(userWorkspaceId);

    if (
      !isDefined(userWorkspace) ||
      userWorkspace.workspaceId !== workspaceId
    ) {
      return null;
    }

    const workspaceMember = await this.workspaceOrmManager
      .getRepositoryWithoutPermissionChecks(WorkspaceMemberWorkspaceEntity)
      .findOneBy({ userId: userWorkspace.userId });

    return isDefined(workspaceMember)
      ? {
          workspaceMemberId: workspaceMember.id,
          firstName: workspaceMember.name?.firstName ?? '',
          lastName: workspaceMember.name?.lastName ?? '',
        }
      : null;
  }

  async launchSequence({
    workspaceId,
    userWorkspaceId,
    campaignId,
    scheduledAt,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    campaignId: string;
    scheduledAt?: Date;
  }): Promise<{
    campaignId: string;
    status: MessageCampaignStatus;
    enrolledCount: number;
  }> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const campaignRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageCampaignWorkspaceEntity,
        );

      const campaign = await campaignRepo.findOneBy({ id: campaignId });

      if (!isDefined(campaign)) {
        throw new EmailingDomainException(
          `Campaign ${campaignId} not found`,
          EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
        );
      }

      if (
        campaign.status !== MessageCampaignStatus.DRAFT &&
        campaign.status !== MessageCampaignStatus.SCHEDULED
      ) {
        throw new EmailingDomainException(
          `Campaign ${campaignId} cannot be launched from status ${campaign.status}`,
          EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
        );
      }

      const { recipientCount, schedule, issues } =
        await this.inspectAudienceAndSchedule(campaign);

      if (issues.length > 0) {
        throw buildCampaignNotReadyException(issues[0]);
      }

      const sequence = await this.compileSequenceOrThrow({
        workspaceId,
        campaign,
      });

      await this.assertSequenceSendersUsableByCallerOrThrow({
        workspaceId,
        userWorkspaceId,
        sequence,
      });

      const isFutureSchedule =
        isDefined(scheduledAt) && scheduledAt.getTime() > Date.now() + 5_000;
      const nextStatus = isFutureSchedule
        ? MessageCampaignStatus.SCHEDULED
        : MessageCampaignStatus.ACTIVE;

      await campaignRepo.update(campaign.id, {
        status: nextStatus,
        sequenceDefinition: sequence,
        publishedSequenceDefinition: sequence,
        sendingSchedule: schedule,
        scheduledAt: isFutureSchedule ? scheduledAt : null,
      });

      const delayMs = isFutureSchedule
        ? Math.max(scheduledAt.getTime() - Date.now(), 0)
        : 0;

      await this.campaignQueueService.add<MaterializeCampaignEnrollmentsJobData>(
        MATERIALIZE_CAMPAIGN_ENROLLMENTS_JOB,
        {
          workspaceId,
          campaignId: campaign.id,
          userWorkspaceId,
          reason: 'LAUNCH',
        },
        {
          isWorkspaceJob: true,
          workspaceId,
          delay: delayMs,
          retryLimit: 3,
        },
      );

      return {
        campaignId: campaign.id,
        status: nextStatus,
        enrolledCount: recipientCount,
      };
    }, authContext);
  }

  async getLaunchCheck({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<CampaignLaunchCheck> {
    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const campaign = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(MessageCampaignWorkspaceEntity)
        .findOneBy({ id: campaignId });

      if (!isDefined(campaign)) {
        throw new EmailingDomainException(
          `Campaign ${campaignId} not found`,
          EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
        );
      }

      const { recipientCount, issues } =
        await this.inspectAudienceAndSchedule(campaign);

      try {
        const sequence = await this.compileSequenceOrThrow({
          workspaceId,
          campaign,
        });

        const rotationIssues: string[] = [];

        if (this.rotationGroupMetadataService) {
          for (const step of sequence.steps) {
            if (
              step.type === 'SEND_EMAIL' &&
              step.settings.senderType === 'ROTATION_GROUP' &&
              isDefined(step.settings.rotationGroupId)
            ) {
              const issue =
                await this.rotationGroupMetadataService.validateGroupForLaunch({
                  workspaceId,
                  rotationGroupId: step.settings.rotationGroupId,
                  expectedChannelKind: CommunicationChannelKind.EMAIL,
                });

              if (isDefined(issue)) {
                rotationIssues.push(`Step "${step.name}": ${issue}`);
              }
            } else if (
              (step.type === 'SEND_LINKEDIN_CONNECTION' ||
                step.type === 'SEND_LINKEDIN_DM') &&
              isDefined(step.settings.rotationGroupId)
            ) {
              const issue =
                await this.rotationGroupMetadataService.validateGroupForLaunch({
                  workspaceId,
                  rotationGroupId: step.settings.rotationGroupId,
                  expectedChannelKind: CommunicationChannelKind.LINKEDIN,
                });

              if (isDefined(issue)) {
                rotationIssues.push(`Step "${step.name}": ${issue}`);
              }
            }
          }
        }

        return {
          recipientCount,
          stepCount: sequence.steps.length,
          issues: [...issues, ...rotationIssues],
        };
      } catch (error) {
        if (!(error instanceof CustomException)) {
          throw error;
        }

        return {
          recipientCount,
          stepCount: 0,
          issues: [...issues, ...error.message.split('; ')],
        };
      }
    }, buildSystemAuthContext(workspaceId));
  }

  private async inspectAudienceAndSchedule(
    campaign: MessageCampaignWorkspaceEntity,
  ): Promise<{
    recipientCount: number;
    schedule: CampaignSendingSchedule;
    issues: string[];
  }> {
    const schedule =
      campaign.sendingSchedule ?? buildDefaultCampaignSendingSchedule('UTC');
    const recipientCount = isDefined(campaign.listId)
      ? await this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            MessageListMemberWorkspaceEntity,
          )
          .countBy({ listId: campaign.listId })
      : 0;
    const issues = validateCampaignSendingSchedule(schedule).map(
      (issue) => issue.message,
    );

    if (!isDefined(campaign.listId)) {
      issues.unshift('Select an audience list before launching the campaign');
    } else if (
      recipientCount === 0 &&
      campaign.enrollmentMode !== 'CONTINUOUS'
    ) {
      issues.unshift('Selected audience list has no recipients');
    }

    return { recipientCount, schedule, issues };
  }

  async materializeEnrollments(
    data: MaterializeCampaignEnrollmentsJobData,
  ): Promise<void> {
    const authContext = buildSystemAuthContext(data.workspaceId);
    const isListSync = data.reason === 'LIST_SYNC';

    await this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const campaignRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageCampaignWorkspaceEntity,
        );
      const campaign = await campaignRepo.findOneBy({ id: data.campaignId });

      if (!isDefined(campaign) || !isDefined(campaign.listId)) {
        return;
      }

      if (isListSync) {
        if (
          campaign.status !== MessageCampaignStatus.ACTIVE ||
          campaign.enrollmentMode !== 'CONTINUOUS'
        ) {
          return;
        }
      } else if (
        campaign.status !== MessageCampaignStatus.ACTIVE &&
        campaign.status !== MessageCampaignStatus.SCHEDULED
      ) {
        return;
      }

      // A job left over from a canceled schedule must not start a later one early.
      if (
        campaign.status === MessageCampaignStatus.SCHEDULED &&
        isDefined(campaign.scheduledAt) &&
        new Date(campaign.scheduledAt).getTime() > Date.now() + 5_000
      ) {
        return;
      }

      if (campaign.status === MessageCampaignStatus.SCHEDULED) {
        await campaignRepo.update(campaign.id, {
          status: MessageCampaignStatus.ACTIVE,
        });
      }

      const sequence =
        campaign.publishedSequenceDefinition ?? campaign.sequenceDefinition;

      if (!isDefined(sequence) || !isDefined(sequence.entryStepId)) {
        return;
      }

      const enrollmentRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          CampaignEnrollmentWorkspaceEntity,
          { shouldSkipEventEmission: true },
        );

      const members = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(MessageListMemberWorkspaceEntity)
        .find({
          where: { listId: campaign.listId },
          select: ['personId'],
        });
      const existingEnrollments = await enrollmentRepo.find({
        where: { campaignId: campaign.id },
        select: ['personId'],
      });
      const enrolledPersonIds = new Set(
        existingEnrollments.map((enrollment) => enrollment.personId),
      );
      const personIdsToEnroll = [
        ...new Set(members.map((member) => member.personId).filter(isDefined)),
      ].filter((personId) => !enrolledPersonIds.has(personId));

      if (personIdsToEnroll.length > 0) {
        // Later joiners are credited to whoever launched the campaign.
        const startedBy = isDefined(data.userWorkspaceId)
          ? await this.findStarter({
              workspaceId: data.workspaceId,
              userWorkspaceId: data.userWorkspaceId,
            })
          : ((
              await enrollmentRepo.findOne({
                where: { campaignId: campaign.id },
                select: ['context'],
                order: { enrolledAt: 'ASC' },
              })
            )?.context?.startedBy ?? null);
        const now = new Date();

        for (const personIdChunk of chunk(
          personIdsToEnroll,
          ENROLLMENT_INSERT_CHUNK_SIZE,
        )) {
          await enrollmentRepo.insert(
            personIdChunk.map((personId) => ({
              id: uuidv5(
                `${campaign.id}:${personId}`,
                CAMPAIGN_ENROLLMENT_ID_NAMESPACE,
              ),
              campaignId: campaign.id,
              personId,
              sequenceVersionNumber: campaign.sequenceVersionNumber ?? 1,
              status: 'ENROLLED' as const,
              currentStepId: sequence.entryStepId,
              currentStepPhase: null,
              nextExecutionAt: now,
              enrolledAt: now,
              context: { stepThreads: {}, startedBy },
              stepHistory: [],
            })),
            { onConflictDoNothing: true },
          );
        }
      }

      // The campaign can be canceled or paused while a large list is enrolled.
      const latestCampaign = await campaignRepo.findOneBy({ id: campaign.id });

      if (latestCampaign?.status === MessageCampaignStatus.CANCELED) {
        await enrollmentRepo.update(
          { campaignId: campaign.id, status: 'ENROLLED' },
          {
            status: 'CANCELED',
            exitReason: 'CAMPAIGN_CANCELED',
            completedAt: new Date(),
            nextExecutionAt: null,
          },
        );
      }

      await this.executionService.refreshCampaignProgress({
        workspaceId: data.workspaceId,
        campaignId: campaign.id,
      });

      if (latestCampaign?.status !== MessageCampaignStatus.ACTIVE) {
        return;
      }

      // Includes rows a failed earlier attempt inserted but never queued.
      const unstartedEnrollments = await enrollmentRepo.find({
        where: { campaignId: campaign.id, status: 'ENROLLED' },
        select: ['id'],
      });

      for (const { id } of unstartedEnrollments) {
        await this.enrollmentQueueService.queueAdvance({
          workspaceId: data.workspaceId,
          enrollmentId: id,
        });
      }

      this.logger.log(
        `Enrolled ${personIdsToEnroll.length} new person(s) in sequence campaign ${campaign.id}`,
      );
    }, authContext);
  }

  async setEnrollmentMode({
    workspaceId,
    campaignId,
    enrollmentMode,
  }: {
    workspaceId: string;
    campaignId: string;
    enrollmentMode: CampaignEnrollmentMode;
  }): Promise<{ campaignId: string; enrollmentMode: CampaignEnrollmentMode }> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const campaignRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageCampaignWorkspaceEntity,
        );
      const campaign = await campaignRepo.findOneBy({ id: campaignId });

      if (!isDefined(campaign)) {
        throw new EmailingDomainException(
          `Campaign ${campaignId} not found`,
          EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
        );
      }

      const editableStatuses: string[] = [
        MessageCampaignStatus.DRAFT,
        MessageCampaignStatus.SCHEDULED,
        MessageCampaignStatus.ACTIVE,
        MessageCampaignStatus.PAUSED,
      ];

      if (!editableStatuses.includes(campaign.status)) {
        throw new EmailingDomainException(
          `Enrollment cannot change for campaign ${campaignId} in status ${campaign.status}`,
          EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
        );
      }

      if (campaign.enrollmentMode !== enrollmentMode) {
        await campaignRepo.update(campaign.id, { enrollmentMode });
      }

      if (campaign.status === MessageCampaignStatus.ACTIVE) {
        if (enrollmentMode === 'CONTINUOUS') {
          await this.enrollmentQueueService.queueListEnrollmentSync({
            workspaceId,
            campaignId: campaign.id,
          });
        } else {
          // Closes the campaign now if everyone already finished.
          await this.executionService.refreshCampaignProgress({
            workspaceId,
            campaignId: campaign.id,
          });
        }
      }

      return { campaignId: campaign.id, enrollmentMode };
    }, authContext);
  }

  async stopEnrollmentsRemovedFromList({
    workspaceId,
    removedMembers,
  }: {
    workspaceId: string;
    removedMembers: { listId: string; personId: string }[];
  }): Promise<void> {
    const authContext = buildSystemAuthContext(workspaceId);

    await this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const listIds = [
        ...new Set(removedMembers.map((member) => member.listId)),
      ];
      const campaigns = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(MessageCampaignWorkspaceEntity)
        .find({
          where: {
            listId: In(listIds),
            status: In([
              MessageCampaignStatus.ACTIVE,
              MessageCampaignStatus.PAUSED,
            ]),
          },
          select: ['id', 'listId'],
        });

      if (campaigns.length === 0) {
        return;
      }

      const enrollmentRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          CampaignEnrollmentWorkspaceEntity,
          { shouldSkipEventEmission: true },
        );
      const memberRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageListMemberWorkspaceEntity,
        );

      for (const campaign of campaigns) {
        const removedPersonIds = removedMembers
          .filter((member) => member.listId === campaign.listId)
          .map((member) => member.personId);

        // The person may have been added back since the event fired.
        const stillListedPersonIds = new Set(
          (
            await memberRepo.find({
              where: {
                listId: campaign.listId ?? undefined,
                personId: In(removedPersonIds),
              },
              select: ['personId'],
            })
          ).map((member) => member.personId),
        );
        const enrollments = await enrollmentRepo.find({
          where: {
            campaignId: campaign.id,
            personId: In(
              removedPersonIds.filter(
                (personId) => !stillListedPersonIds.has(personId),
              ),
            ),
            status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
          },
          select: ['id'],
        });

        for (const { id } of enrollments) {
          await this.cancelEnrollment({
            workspaceId,
            enrollmentId: id,
            exitReason: 'REMOVED_FROM_LIST',
          });
        }

        if (enrollments.length > 0) {
          await this.executionService.refreshCampaignProgress({
            workspaceId,
            campaignId: campaign.id,
          });
        }
      }
    }, authContext);
  }

  async pauseSequence({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<{ campaignId: string; status: MessageCampaignStatus }> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.cacheLockService.withLock(
      () =>
        this.workspaceOrmManager.executeInWorkspaceContext(async () => {
          const campaignRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              MessageCampaignWorkspaceEntity,
            );
          const campaign = await campaignRepo.findOneBy({ id: campaignId });

          if (!isDefined(campaign)) {
            throw new EmailingDomainException(
              `Campaign ${campaignId} not found`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
            );
          }

          if (campaign.status !== MessageCampaignStatus.ACTIVE) {
            throw new EmailingDomainException(
              `Only ACTIVE campaigns can be paused (current: ${campaign.status})`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
            );
          }

          await campaignRepo.update(campaign.id, {
            status: MessageCampaignStatus.PAUSED,
          });

          const enrollmentRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              CampaignEnrollmentWorkspaceEntity,
              { shouldSkipEventEmission: true },
            );

          const runningEnrollments = await enrollmentRepo.find({
            where: {
              campaignId: campaign.id,
              status: In(RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES),
            },
            select: ['id'],
          });

          // One statement per status so an enrollment that finishes meanwhile is
          // left alone and each paused one remembers what it was doing.
          for (const status of RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES) {
            await enrollmentRepo.update(
              { campaignId: campaign.id, status },
              { status: 'PAUSED', pausedPriorStatus: status },
            );
          }

          await this.pendingWakeUpService.cancelMany({
            workspaceId,
            ownerType: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
            ownerIds: runningEnrollments.map(({ id }) => id),
          });

          await this.executionService.clearCampaignWakeQueue({
            workspaceId,
            campaignId: campaign.id,
          });

          return {
            campaignId: campaign.id,
            status: MessageCampaignStatus.PAUSED,
          };
        }, authContext),
      `campaign-lifecycle:${workspaceId}:${campaignId}`,
      { ms: 200, maxRetries: 100 },
    );
  }

  async resumeSequence({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<{ campaignId: string; status: MessageCampaignStatus }> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.cacheLockService.withLock(
      () =>
        this.workspaceOrmManager.executeInWorkspaceContext(async () => {
          const campaignRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              MessageCampaignWorkspaceEntity,
            );
          const campaign = await campaignRepo.findOneBy({ id: campaignId });

          if (!isDefined(campaign)) {
            throw new EmailingDomainException(
              `Campaign ${campaignId} not found`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
            );
          }

          if (campaign.status !== MessageCampaignStatus.PAUSED) {
            throw new EmailingDomainException(
              `Only PAUSED campaigns can be resumed (current: ${campaign.status})`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
            );
          }

          const sequence = await this.compileSequenceOrThrow({
            workspaceId,
            campaign,
          });

          await campaignRepo.update(campaign.id, {
            status: MessageCampaignStatus.ACTIVE,
            sequenceDefinition: sequence,
            publishedSequenceDefinition: sequence,
          });

          await this.reconcileOrphanedEnrollments({
            workspaceId,
            campaignId: campaign.id,
            sequence,
          });

          const enrollmentRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              CampaignEnrollmentWorkspaceEntity,
              { shouldSkipEventEmission: true },
            );

          // Left running with no wake-up when a job saw the campaign already paused.
          const strandedEnrollments = await enrollmentRepo.find({
            where: {
              campaignId: campaign.id,
              status: In(['ENROLLED', 'ACTIVE']),
            },
            select: ['id', 'currentStepId'],
          });

          const pausedEnrollments = await enrollmentRepo.find({
            where: {
              campaignId: campaign.id,
              status: 'PAUSED',
            },
          });

          await this.executionService.clearCampaignWakeQueue({
            workspaceId,
            campaignId: campaign.id,
          });

          const now = new Date();

          for (const enrollment of pausedEnrollments) {
            const restoredStatus: CampaignEnrollmentStatus =
              enrollment.pausedPriorStatus ?? 'ACTIVE';

            if (
              restoredStatus === 'WAITING_DELAY' &&
              !isDefined(enrollment.context?.pendingWorkflowRun) &&
              isDefined(enrollment.nextExecutionAt) &&
              enrollment.nextExecutionAt.getTime() > now.getTime() &&
              isDefined(enrollment.currentStepId)
            ) {
              const restored = await enrollmentRepo.update(
                { id: enrollment.id, status: 'PAUSED' },
                { status: 'WAITING_DELAY', pausedPriorStatus: null },
              );

              if ((restored.affected ?? 0) === 0) {
                continue;
              }

              await this.pendingWakeUpService.arm({
                workspaceId,
                owner: {
                  type: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
                  id: enrollment.id,
                  key: `${enrollment.currentStepId}:delay`,
                },
                condition: {
                  type: 'TIME',
                  resumeAt: enrollment.nextExecutionAt.toISOString(),
                },
                payload: {
                  campaignId: campaign.id,
                  stepId: enrollment.currentStepId,
                  purpose: 'DELAY',
                },
              });

              continue;
            }

            const wasWaiting =
              restoredStatus === 'WAITING_DELAY' ||
              restoredStatus === 'WAITING_SEND_SLOT';

            // Past-due work goes back through the pacer so resume does not burst.
            const restored = await enrollmentRepo.update(
              { id: enrollment.id, status: 'PAUSED' },
              {
                status: 'ACTIVE',
                pausedPriorStatus: null,
                ...(wasWaiting ? { currentStepPhase: 'EXECUTING' } : {}),
              },
            );

            if ((restored.affected ?? 0) === 0) {
              continue;
            }

            await this.enrollmentQueueService.queueAdvance({
              workspaceId,
              enrollmentId: enrollment.id,
              expectedStepId: enrollment.currentStepId ?? undefined,
              resumedFromPurpose:
                restoredStatus === 'WAITING_DELAY' ? 'DELAY' : undefined,
            });
          }

          for (const enrollment of strandedEnrollments) {
            await this.enrollmentQueueService.queueAdvance({
              workspaceId,
              enrollmentId: enrollment.id,
              expectedStepId: enrollment.currentStepId ?? undefined,
            });
          }

          if (campaign.enrollmentMode === 'CONTINUOUS') {
            await this.enrollmentQueueService.queueListEnrollmentSync({
              workspaceId,
              campaignId: campaign.id,
            });
          }

          return {
            campaignId: campaign.id,
            status: MessageCampaignStatus.ACTIVE,
          };
        }, authContext),
      `campaign-lifecycle:${workspaceId}:${campaignId}`,
      { ms: 200, maxRetries: 100 },
    );
  }

  async cancelSequence({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<{ campaignId: string; status: MessageCampaignStatus }> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.cacheLockService.withLock(
      () =>
        this.workspaceOrmManager.executeInWorkspaceContext(async () => {
          const campaignRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              MessageCampaignWorkspaceEntity,
            );
          const campaign = await campaignRepo.findOneBy({ id: campaignId });

          if (!isDefined(campaign)) {
            throw new EmailingDomainException(
              `Campaign ${campaignId} not found`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_FOUND,
            );
          }

          if (
            campaign.status !== MessageCampaignStatus.SCHEDULED &&
            campaign.status !== MessageCampaignStatus.ACTIVE &&
            campaign.status !== MessageCampaignStatus.PAUSED
          ) {
            throw new EmailingDomainException(
              `Campaign ${campaignId} cannot be canceled from status ${campaign.status}`,
              EmailingDomainExceptionCode.MESSAGE_CAMPAIGN_NOT_SENDABLE,
            );
          }

          const nextStatus =
            campaign.status === MessageCampaignStatus.SCHEDULED
              ? MessageCampaignStatus.DRAFT
              : MessageCampaignStatus.CANCELED;

          await campaignRepo.update(campaign.id, {
            status: nextStatus,
            scheduledAt: null,
          });

          const enrollmentRepo =
            this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
              CampaignEnrollmentWorkspaceEntity,
              { shouldSkipEventEmission: true },
            );

          const nonTerminal = await enrollmentRepo.find({
            where: {
              campaignId: campaign.id,
              status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
            },
            select: ['id'],
          });

          for (const { id } of nonTerminal) {
            await this.cancelEnrollment({
              workspaceId,
              enrollmentId: id,
              exitReason: 'CAMPAIGN_CANCELED',
            });
          }

          await this.executionService.clearCampaignWakeQueue({
            workspaceId,
            campaignId: campaign.id,
          });

          await this.executionService.refreshCampaignProgress({
            workspaceId,
            campaignId: campaign.id,
          });

          return {
            campaignId: campaign.id,
            status: nextStatus,
          };
        }, authContext),
      `campaign-lifecycle:${workspaceId}:${campaignId}`,
      { ms: 200, maxRetries: 100 },
    );
  }

  async stopEnrollment({
    workspaceId,
    enrollmentId,
  }: {
    workspaceId: string;
    enrollmentId: string;
  }): Promise<boolean> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const enrollmentRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          CampaignEnrollmentWorkspaceEntity,
          { shouldSkipEventEmission: true },
        );

      const enrollment = await enrollmentRepo.findOneBy({ id: enrollmentId });

      if (!isDefined(enrollment)) {
        return false;
      }

      const canceled = await this.cancelEnrollment({
        workspaceId,
        enrollmentId: enrollment.id,
        exitReason: 'MANUAL_STOP',
      });

      if (!canceled) {
        return false;
      }

      await this.executionService.refreshCampaignProgress({
        workspaceId,
        campaignId: enrollment.campaignId,
      });

      return true;
    }, authContext);
  }

  private async cancelEnrollment({
    workspaceId,
    enrollmentId,
    exitReason,
  }: {
    workspaceId: string;
    enrollmentId: string;
    exitReason: 'CAMPAIGN_CANCELED' | 'MANUAL_STOP' | 'REMOVED_FROM_LIST';
  }): Promise<boolean> {
    const enrollmentRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
        CampaignEnrollmentWorkspaceEntity,
        { shouldSkipEventEmission: true },
      );

    const canceled = await enrollmentRepo.update(
      {
        id: enrollmentId,
        status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
      },
      {
        status: 'CANCELED',
        exitReason,
        completedAt: new Date(),
        nextExecutionAt: null,
      },
    );

    if ((canceled.affected ?? 0) === 0) {
      return false;
    }

    const enrollment = await enrollmentRepo.findOneBy({ id: enrollmentId });

    await this.workflowActionService.stopRun({
      workspaceId,
      context: enrollment?.context,
    });

    await this.pendingWakeUpService.cancel({
      workspaceId,
      owner: {
        type: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
        id: enrollmentId,
      },
    });

    return true;
  }

  private async reconcileOrphanedEnrollments({
    workspaceId,
    campaignId,
    sequence,
  }: {
    workspaceId: string;
    campaignId: string;
    sequence: CampaignSequenceDefinition;
  }): Promise<number> {
    const validStepIds = new Set(sequence.steps.map((step) => step.id));
    const enrollmentRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
        CampaignEnrollmentWorkspaceEntity,
        { shouldSkipEventEmission: true },
      );

    const nonTerminalEnrollments = await enrollmentRepo.find({
      where: {
        campaignId,
        status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
      },
      select: ['id', 'currentStepId', 'stepHistory'],
    });

    const orphanedEnrollments = nonTerminalEnrollments.filter(
      (enrollment) =>
        isDefined(enrollment.currentStepId) &&
        !validStepIds.has(enrollment.currentStepId),
    );

    if (orphanedEnrollments.length === 0) {
      return 0;
    }

    await this.pendingWakeUpService.cancelMany({
      workspaceId,
      ownerType: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
      ownerIds: orphanedEnrollments.map(({ id }) => id),
    });

    for (const enrollment of orphanedEnrollments) {
      const stepHistory = enrollment.stepHistory ?? [];
      const lastFinishedAt = stepHistory[stepHistory.length - 1]?.finishedAt;
      const parsedFinishedAt = isDefined(lastFinishedAt)
        ? new Date(lastFinishedAt)
        : undefined;
      const completedAt =
        isDefined(parsedFinishedAt) && !Number.isNaN(parsedFinishedAt.getTime())
          ? parsedFinishedAt
          : new Date();

      await enrollmentRepo.update(
        {
          id: enrollment.id,
          status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
          currentStepId: enrollment.currentStepId,
        },
        {
          status: 'COMPLETED',
          currentStepId: null,
          currentStepPhase: null,
          nextExecutionAt: null,
          pausedPriorStatus: null,
          completedAt,
        },
      );
    }

    await this.executionService.refreshCampaignProgress({
      workspaceId,
      campaignId,
    });

    return orphanedEnrollments.length;
  }

  async getStepMetrics({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<CampaignStepMetrics[]> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const campaign = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(MessageCampaignWorkspaceEntity)
        .findOneBy({ id: campaignId });

      if (!isDefined(campaign)) {
        return [];
      }

      const sequence = await this.resolveLiveSequence({
        workspaceId,
        campaign,
      });

      if (!isDefined(sequence)) {
        return [];
      }

      const [enrollments, deliveries] = await Promise.all([
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignEnrollmentWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .find({
            where: { campaignId },
            select: ['currentStepId', 'status', 'stepHistory'],
          }),
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignDeliveryWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .find({
            where: { campaignId },
            select: [
              'stepId',
              'state',
              'deliveredAt',
              'bouncedAt',
              'openedAt',
              'clickedAt',
              'repliedAt',
              'acceptedAt',
            ],
          }),
      ]);

      const metricsByStepId = new Map<string, CampaignStepMetrics>();
      const branchCountMaps = new Map<string, Map<string, number>>();

      for (const step of sequence.steps) {
        metricsByStepId.set(step.id, {
          stepId: step.id,
          enrolledCount: 0,
          waitingDelayCount: 0,
          waitingSendSlotCount: 0,
          sentCount: 0,
          deliveredCount: 0,
          openedCount: 0,
          clickedCount: 0,
          repliedCount: 0,
          acceptedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          branches: [],
        });

        if (step.type === 'CONDITION') {
          branchCountMaps.set(
            step.id,
            new Map(step.settings.branches.map((branch) => [branch.id, 0])),
          );
        }
      }

      for (const enrollment of enrollments) {
        if (isDefined(enrollment.currentStepId)) {
          const metric = metricsByStepId.get(enrollment.currentStepId);

          if (isDefined(metric)) {
            if (enrollment.status === 'WAITING_DELAY') {
              metric.waitingDelayCount += 1;
            } else if (enrollment.status === 'WAITING_SEND_SLOT') {
              metric.waitingSendSlotCount += 1;
            }
          }
        }

        const seenStepIds = new Set<string>();

        for (const entry of enrollment.stepHistory ?? []) {
          seenStepIds.add(entry.stepId);

          if (isDefined(entry.branchId)) {
            const branchMap = branchCountMaps.get(entry.stepId);

            if (isDefined(branchMap)) {
              branchMap.set(
                entry.branchId,
                (branchMap.get(entry.branchId) ?? 0) + 1,
              );
            }
          }

          // Failures with a delivery are counted from the delivery below.
          const metric = metricsByStepId.get(entry.stepId);

          if (isDefined(metric) && !isDefined(entry.deliveryId)) {
            if (entry.status === 'FAILED') {
              metric.failedCount += 1;
            } else if (entry.status === 'SKIPPED') {
              metric.skippedCount += 1;
            }
          }
        }

        if (isDefined(enrollment.currentStepId)) {
          seenStepIds.add(enrollment.currentStepId);
        }

        for (const stepId of seenStepIds) {
          const metric = metricsByStepId.get(stepId);

          if (isDefined(metric)) {
            metric.enrolledCount += 1;
          }
        }
      }

      for (const delivery of deliveries) {
        const metric = metricsByStepId.get(delivery.stepId);

        if (!isDefined(metric)) {
          continue;
        }

        if (delivery.state === CAMPAIGN_DELIVERY_STATE.SENT) {
          metric.sentCount += 1;
        } else if (delivery.state === CAMPAIGN_DELIVERY_STATE.FAILED) {
          metric.failedCount += 1;
        } else if (delivery.state === CAMPAIGN_DELIVERY_STATE.SKIPPED) {
          metric.skippedCount += 1;
        }

        if (isDefined(delivery.deliveredAt) && !isDefined(delivery.bouncedAt)) {
          metric.deliveredCount += 1;
        }

        if (isDefined(delivery.openedAt)) {
          metric.openedCount += 1;
        }

        if (isDefined(delivery.clickedAt)) {
          metric.clickedCount += 1;
        }

        if (isDefined(delivery.repliedAt)) {
          metric.repliedCount += 1;
        }

        if (isDefined(delivery.acceptedAt)) {
          metric.acceptedCount += 1;
        }
      }

      for (const [stepId, branchMap] of branchCountMaps.entries()) {
        const metric = metricsByStepId.get(stepId);

        if (isDefined(metric)) {
          metric.branches = [...branchMap.entries()].map(
            ([branchId, count]) => ({
              branchId,
              count,
            }),
          );
        }
      }

      return [...metricsByStepId.values()];
    }, authContext);
  }
}
