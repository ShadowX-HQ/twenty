import { Injectable, Logger, Optional } from '@nestjs/common';

import {
  type CampaignEnrollmentAssignedSender,
  type CampaignEnrollmentContext,
  type CampaignEnrollmentStepHistoryEntry,
  type CampaignSendingSchedule,
  type CampaignSequenceDefinition,
  type CampaignStep,
  CommunicationChannelKind,
  MessageCampaignStatus,
} from 'twenty-shared/types';
import {
  buildDefaultCampaignSendingSchedule,
  isDefined,
} from 'twenty-shared/utils';
import { In } from 'typeorm';

import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';
import { CommunicationRotationService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation.service';
import { PendingWakeUpService } from 'src/engine/core-modules/pending-wake-up/services/pending-wake-up.service';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import {
  CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
  NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES,
  RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES,
} from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignConditionEvaluatorService } from 'src/modules/emailing/sequence/services/campaign-condition-evaluator.service';
import { CampaignEnrollmentQueueService } from 'src/modules/emailing/sequence/services/campaign-enrollment-queue.service';
import { CampaignEnrollmentStateService } from 'src/modules/emailing/sequence/services/campaign-enrollment-state.service';
import { CampaignScheduleWindowService } from 'src/modules/emailing/sequence/services/campaign-schedule-window.service';
import { CampaignSendPacerService } from 'src/modules/emailing/sequence/services/campaign-send-pacer.service';
import { CampaignStepDispatchService } from 'src/modules/emailing/sequence/services/campaign-step-dispatch.service';
import { CampaignWorkflowActionService } from 'src/modules/emailing/sequence/services/campaign-workflow-action.service';
import { type AdvanceCampaignEnrollmentJobData } from 'src/modules/emailing/sequence/types/advance-campaign-enrollment-job-data.type';
import { MessageCampaignStatisticsService } from 'src/modules/emailing/services/message-campaign-statistics.service';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';
import { PersonWorkspaceEntity } from 'src/modules/person/standard-objects/person.workspace-entity';

const IMMEDIATE_SEND_THRESHOLD_MS = 2_000;
const MAX_SYNCHRONOUS_STEPS_PER_JOB = 10;
const WORKFLOW_RUN_POLL_DELAYS_MS = [
  3_000, 5_000, 10_000, 30_000, 60_000, 300_000,
];

@Injectable()
export class CampaignSequenceExecutionService {
  private readonly logger = new Logger(CampaignSequenceExecutionService.name);

  constructor(
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly cacheLockService: CacheLockService,
    private readonly pendingWakeUpService: PendingWakeUpService,
    private readonly scheduleWindowService: CampaignScheduleWindowService,
    private readonly sendPacerService: CampaignSendPacerService,
    private readonly conditionEvaluatorService: CampaignConditionEvaluatorService,
    private readonly stepDispatchService: CampaignStepDispatchService,
    private readonly workflowActionService: CampaignWorkflowActionService,
    private readonly enrollmentStateService: CampaignEnrollmentStateService,
    private readonly statisticsService: MessageCampaignStatisticsService,
    private readonly enrollmentQueueService: CampaignEnrollmentQueueService,
    @Optional()
    private readonly communicationRotationService?: CommunicationRotationService,
  ) {}

  async advanceEnrollment(
    data: AdvanceCampaignEnrollmentJobData,
  ): Promise<void> {
    const lockKey = `campaign-enrollment:${data.workspaceId}:${data.enrollmentId}`;

    await this.cacheLockService.withLock(
      () => this.advanceEnrollmentLocked(data),
      lockKey,
      { ms: 20_000, maxRetries: 5 },
    );
  }

  private async advanceEnrollmentLocked(
    data: AdvanceCampaignEnrollmentJobData,
  ): Promise<void> {
    const authContext = buildSystemAuthContext(data.workspaceId);

    await this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const enrollmentRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          CampaignEnrollmentWorkspaceEntity,
          { shouldSkipEventEmission: true },
        );
      const campaignRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageCampaignWorkspaceEntity,
          { shouldSkipEventEmission: true },
        );

      const enrollment = await enrollmentRepo.findOneBy({
        id: data.enrollmentId,
      });

      if (!isDefined(enrollment)) {
        return;
      }

      if (!RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES.includes(enrollment.status)) {
        return;
      }

      if (
        isDefined(data.expectedStepId) &&
        enrollment.currentStepId !== data.expectedStepId
      ) {
        return;
      }

      const campaign = await campaignRepo.findOneBy({
        id: enrollment.campaignId,
      });

      if (
        !isDefined(campaign) ||
        campaign.status !== MessageCampaignStatus.ACTIVE
      ) {
        return;
      }

      const sequence: CampaignSequenceDefinition | null =
        campaign.publishedSequenceDefinition ?? campaign.sequenceDefinition;
      const schedule: CampaignSendingSchedule =
        campaign.sendingSchedule ?? buildDefaultCampaignSendingSchedule('UTC');

      if (!isDefined(sequence) || sequence.steps.length === 0) {
        await this.completeEnrollment({
          workspaceId: data.workspaceId,
          enrollment,
          campaignId: campaign.id,
          context: enrollment.context ?? { stepThreads: {} },
          stepHistory: enrollment.stepHistory ?? [],
        });

        return;
      }

      const stepById = new Map(sequence.steps.map((step) => [step.id, step]));

      // Enrollments start on the entry step, so no current step means finished.
      let currentStepId = enrollment.currentStepId;
      let currentPhase = enrollment.currentStepPhase;
      let resumedPurpose = data.resumedFromPurpose;
      let context: CampaignEnrollmentContext = enrollment.context ?? {
        stepThreads: {},
      };
      const stepHistory: CampaignEnrollmentStepHistoryEntry[] = [
        ...(enrollment.stepHistory ?? []),
      ];

      const person = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(PersonWorkspaceEntity, {
          shouldSkipEventEmission: true,
        })
        .findOneBy({ id: enrollment.personId });

      if (!isDefined(person)) {
        await this.enrollmentStateService.finish({
          enrollmentId: enrollment.id,
          outcome: {
            status: 'CANCELED',
            exitReason: 'PERSON_DELETED',
            currentStepId,
            context,
            stepHistory,
          },
        });
        await this.refreshCampaignProgress({
          workspaceId: data.workspaceId,
          campaignId: campaign.id,
        });

        return;
      }

      for (
        let stepIterations = 0;
        stepIterations < MAX_SYNCHRONOUS_STEPS_PER_JOB;
        stepIterations++
      ) {
        if (!isDefined(currentStepId)) {
          await this.completeEnrollment({
            workspaceId: data.workspaceId,
            enrollment,
            campaignId: campaign.id,
            context,
            stepHistory,
          });

          return;
        }

        const step = stepById.get(currentStepId);

        if (!isDefined(step)) {
          const lastFinishedAt =
            stepHistory[stepHistory.length - 1]?.finishedAt;
          const completedAt = isDefined(lastFinishedAt)
            ? new Date(lastFinishedAt)
            : undefined;

          await this.completeEnrollment({
            workspaceId: data.workspaceId,
            enrollment,
            campaignId: campaign.id,
            context,
            stepHistory,
            completedAt:
              isDefined(completedAt) && !Number.isNaN(completedAt.getTime())
                ? completedAt
                : undefined,
          });

          return;
        }

        const now = new Date();

        // Phase 1: Per-step delayBefore (shared across actions and condition steps).
        const hasCompletedDelay =
          resumedPurpose === 'DELAY' ||
          resumedPurpose === 'SEND_SLOT' ||
          resumedPurpose === 'SEND_SLOT_RETRY' ||
          currentPhase === 'WAITING_SEND_SLOT' ||
          currentPhase === 'EXECUTING';

        if (!hasCompletedDelay && step.delayBefore.mode !== 'IMMEDIATE') {
          const resumeAt = this.scheduleWindowService.computeDelayResumeAt({
            now,
            delayBefore: step.delayBefore,
            schedule,
          });

          if (
            resumeAt.getTime() >
            now.getTime() + IMMEDIATE_SEND_THRESHOLD_MS
          ) {
            const saved = await this.enrollmentStateService.saveProgress({
              enrollmentId: enrollment.id,
              progress: {
                status: 'WAITING_DELAY',
                currentStepId: step.id,
                currentStepPhase: 'WAITING_DELAY',
                nextExecutionAt: resumeAt,
                context,
                stepHistory,
              },
            });

            if (saved !== 'SAVED') {
              return;
            }

            await this.pendingWakeUpService.arm({
              workspaceId: data.workspaceId,
              owner: {
                type: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
                id: enrollment.id,
                key: `${step.id}:delay`,
              },
              condition: {
                type: 'TIME',
                resumeAt: resumeAt.toISOString(),
              },
              payload: {
                campaignId: campaign.id,
                stepId: step.id,
                purpose: 'DELAY',
              },
            });

            return;
          }
        }

        // Phase 2: Condition steps evaluate immediately once delayBefore elapses.
        if (step.type === 'CONDITION') {
          const enteredAt = now.toISOString();
          const matchedBranch =
            await this.conditionEvaluatorService.evaluateConditionStep({
              step,
              enrollment,
              person,
              schedule,
            });

          stepHistory.push({
            stepId: step.id,
            stepType: step.type,
            status: 'COMPLETED',
            enteredAt,
            finishedAt: new Date().toISOString(),
            branchId: matchedBranch.id,
          });

          currentStepId = matchedBranch.nextStepIds[0] ?? null;
          currentPhase = null;
          resumedPurpose = undefined;

          const saved = await this.enrollmentStateService.saveProgress({
            enrollmentId: enrollment.id,
            progress: {
              status: 'ACTIVE',
              currentStepId,
              currentStepPhase: null,
              nextExecutionAt: null,
              context,
              stepHistory,
            },
          });

          if (saved !== 'SAVED') {
            return;
          }

          continue;
        }

        if (step.type === 'WORKFLOW_ACTION') {
          if (!isDefined(campaign.coreWorkflowId)) {
            throw new Error(`Campaign ${campaign.id} has no workflow`);
          }

          const pendingRun =
            context.pendingWorkflowRun?.stepId === step.id
              ? context.pendingWorkflowRun
              : null;
          let outcome = null;
          let startError: string | null = null;

          if (isDefined(pendingRun)) {
            outcome = await this.workflowActionService.readRun({
              workspaceId: data.workspaceId,
              workflowRunId: pendingRun.workflowRunId,
              stepId: step.id,
            });
          }

          if (!isDefined(pendingRun) || outcome?.outcome === 'PENDING') {
            let workflowRunId = pendingRun?.workflowRunId;

            if (!isDefined(workflowRunId)) {
              const claimed = await this.enrollmentStateService.saveProgress({
                enrollmentId: enrollment.id,
                progress: {
                  status: 'ACTIVE',
                  currentStepId: step.id,
                  currentStepPhase: 'EXECUTING',
                  nextExecutionAt: null,
                  context,
                  stepHistory,
                },
              });

              if (claimed !== 'SAVED') {
                return;
              }

              try {
                workflowRunId = await this.workflowActionService.startRun({
                  workspaceId: data.workspaceId,
                  coreWorkflowId: campaign.coreWorkflowId,
                  campaignName: campaign.name,
                  enrollmentId: enrollment.id,
                  step,
                  person,
                  context,
                });
              } catch (error) {
                startError =
                  error instanceof Error ? error.message : String(error);
              }
            }

            if (isDefined(workflowRunId)) {
              await this.armWorkflowRunWakeUp({
                workspaceId: data.workspaceId,
                campaignId: campaign.id,
                enrollmentId: enrollment.id,
                stepId: step.id,
                workflowRunId,
                pollCount: pendingRun ? pendingRun.pollCount + 1 : 0,
                context,
                stepHistory,
              });

              return;
            }
          }

          const enteredAt = now.toISOString();

          context = { ...context, pendingWorkflowRun: null };

          if (isDefined(startError) || outcome?.outcome === 'FAILED') {
            const error =
              startError ??
              (outcome?.outcome === 'FAILED' ? outcome.error : null);

            stepHistory.push({
              stepId: step.id,
              stepType: step.type,
              status: 'FAILED',
              enteredAt,
              finishedAt: enteredAt,
              error,
            });

            await this.enrollmentStateService.finish({
              enrollmentId: enrollment.id,
              outcome: {
                status: 'FAILED',
                currentStepId: step.id,
                exitReason: 'STEP_FAILED',
                context: { ...context, lastError: error },
                stepHistory,
              },
            });
            await this.refreshCampaignProgress({
              workspaceId: data.workspaceId,
              campaignId: campaign.id,
            });

            return;
          }

          const isFilteredOut = outcome?.outcome === 'FILTERED_OUT';

          stepHistory.push({
            stepId: step.id,
            stepType: step.type,
            status: isFilteredOut ? 'SKIPPED' : 'COMPLETED',
            enteredAt,
            finishedAt: enteredAt,
          });

          if (outcome?.outcome === 'SUCCEEDED' && isDefined(outcome.result)) {
            context = {
              ...context,
              stepResults: {
                ...context.stepResults,
                [step.id]: outcome.result,
              },
            };
          }

          currentStepId = isFilteredOut ? null : (step.nextStepIds[0] ?? null);
          currentPhase = null;
          resumedPurpose = undefined;

          const saved = await this.enrollmentStateService.saveProgress({
            enrollmentId: enrollment.id,
            progress: {
              status: 'ACTIVE',
              currentStepId,
              currentStepPhase: null,
              nextExecutionAt: null,
              context,
              stepHistory,
            },
          });

          if (saved !== 'SAVED') {
            return;
          }

          continue;
        }

        const isResumedForReservedSlot = resumedPurpose === 'SEND_SLOT';
        let resolvedRotationSender: CampaignEnrollmentAssignedSender | null =
          null;

        const rotationGroupId = this.getStepRotationGroupId(step);

        if (isDefined(rotationGroupId)) {
          const existingStepSender = context.stepSenders?.[step.id];

          if (isResumedForReservedSlot && isDefined(existingStepSender)) {
            resolvedRotationSender = existingStepSender;
          } else {
            const rotationResolution = await this.resolveRotationSenderForStep({
              workspaceId: data.workspaceId,
              step,
              rotationGroupId,
              context,
              recipientEmail: person.emails?.primaryEmail ?? null,
              now,
            });

            if (rotationResolution.status === 'DEFER') {
              await this.armSendSlotWakeUp({
                workspaceId: data.workspaceId,
                campaignId: campaign.id,
                enrollmentId: enrollment.id,
                stepId: step.id,
                resumeAt: rotationResolution.retryAt,
                context,
                stepHistory,
              });

              return;
            }

            if (rotationResolution.status === 'UNAVAILABLE') {
              const failedAt = new Date().toISOString();

              stepHistory.push({
                stepId: step.id,
                stepType: step.type,
                status: 'FAILED',
                enteredAt: failedAt,
                finishedAt: failedAt,
                error: rotationResolution.reason,
              });

              await this.enrollmentStateService.finish({
                enrollmentId: enrollment.id,
                outcome: {
                  status: 'FAILED',
                  currentStepId: step.id,
                  exitReason: 'STEP_FAILED',
                  context: { ...context, lastError: rotationResolution.reason },
                  stepHistory,
                },
              });

              await this.refreshCampaignProgress({
                workspaceId: data.workspaceId,
                campaignId: campaign.id,
              });

              return;
            }

            resolvedRotationSender = rotationResolution.sender;
            context = {
              ...context,
              assignedSenders: {
                ...(context.assignedSenders ?? {}),
                [rotationGroupId]: resolvedRotationSender,
              },
              stepSenders: {
                ...(context.stepSenders ?? {}),
                [step.id]: resolvedRotationSender,
              },
            };
          }
        }

        // Checked before the pacer so a blocked send never uses up the daily cap.
        const deferral = await this.stepDispatchService.findSendDeferral({
          workspaceId: data.workspaceId,
          step,
          schedule,
          resolvedSenderType: resolvedRotationSender?.senderType,
        });

        if (isDefined(deferral)) {
          await this.armSendSlotWakeUp({
            workspaceId: data.workspaceId,
            campaignId: campaign.id,
            enrollmentId: enrollment.id,
            stepId: step.id,
            resumeAt: deferral.retryAt,
            context: { ...context, isHeldForCredits: true },
            stepHistory,
          });

          return;
        }

        context = { ...context, isHeldForCredits: false };

        // Phase 3: Outbound action steps respect sending windows and per-sender interval pacing.
        if (!isResumedForReservedSlot) {
          const senderKey =
            resolvedRotationSender?.senderKey ??
            this.stepDispatchService.resolveSenderKey(step);
          const slot = await this.sendPacerService.reserveSlot({
            workspaceId: data.workspaceId,
            campaignId: campaign.id,
            senderKey,
            schedule,
            isRetry: resumedPurpose === 'SEND_SLOT_RETRY',
            now,
          });

          if (!slot.admitted) {
            await this.armSendSlotWakeUp({
              workspaceId: data.workspaceId,
              campaignId: campaign.id,
              enrollmentId: enrollment.id,
              stepId: step.id,
              resumeAt: slot.retryAt,
              wakeUpPurpose:
                slot.reason === 'PACED' ? 'SEND_SLOT_RETRY' : undefined,
              context,
              stepHistory,
            });

            return;
          }

          if (
            slot.executeAt.getTime() >
            now.getTime() + IMMEDIATE_SEND_THRESHOLD_MS
          ) {
            await this.armSendSlotWakeUp({
              workspaceId: data.workspaceId,
              campaignId: campaign.id,
              enrollmentId: enrollment.id,
              stepId: step.id,
              resumeAt: slot.executeAt,
              wakeUpPurpose: 'SEND_SLOT',
              context,
              stepHistory,
            });

            return;
          }
        } else if (
          !this.scheduleWindowService.isWithinSendingWindow({ now, schedule })
        ) {
          // If the reserved slot slipped past the window edge, defer cleanly to next window.
          const nextWindowAt =
            this.scheduleWindowService.computeNextEligibleSendTime({
              now,
              schedule,
            });

          await this.armSendSlotWakeUp({
            workspaceId: data.workspaceId,
            campaignId: campaign.id,
            enrollmentId: enrollment.id,
            stepId: step.id,
            resumeAt: nextWindowAt,
            context,
            stepHistory,
          });

          return;
        }

        const claimed = await this.enrollmentStateService.saveProgress({
          enrollmentId: enrollment.id,
          progress: {
            status: 'ACTIVE',
            currentStepId: step.id,
            currentStepPhase: 'EXECUTING',
            nextExecutionAt: null,
            context,
            stepHistory,
          },
        });

        if (claimed !== 'SAVED') {
          return;
        }

        const enteredAt = new Date().toISOString();
        const dispatchResult = await this.dispatchOutboundStep({
          workspaceId: data.workspaceId,
          campaign,
          enrollment: { ...enrollment, context },
          step,
          person,
          schedule,
        });

        if (dispatchResult.outcome === 'DEFER') {
          await this.armSendSlotWakeUp({
            workspaceId: data.workspaceId,
            campaignId: campaign.id,
            enrollmentId: enrollment.id,
            stepId: step.id,
            resumeAt: dispatchResult.retryAt,
            context,
            stepHistory,
          });

          return;
        }

        if (dispatchResult.outcome === 'FAILED') {
          stepHistory.push({
            stepId: step.id,
            stepType: step.type,
            status: 'FAILED',
            enteredAt,
            finishedAt: new Date().toISOString(),
            deliveryId: dispatchResult.deliveryId,
            error: dispatchResult.error,
          });

          context = {
            ...context,
            lastError: dispatchResult.error,
          };

          await this.enrollmentStateService.finish({
            enrollmentId: enrollment.id,
            outcome: {
              status: 'FAILED',
              currentStepId: step.id,
              exitReason: 'STEP_FAILED',
              context,
              stepHistory,
            },
          });

          await this.refreshCampaignProgress({
            workspaceId: data.workspaceId,
            campaignId: campaign.id,
          });

          return;
        }

        if (dispatchResult.outcome === 'SKIPPED') {
          stepHistory.push({
            stepId: step.id,
            stepType: step.type,
            status: 'SKIPPED',
            enteredAt,
            finishedAt: new Date().toISOString(),
            deliveryId: dispatchResult.deliveryId,
            error: dispatchResult.reason,
          });

          if (!dispatchResult.continueSequence) {
            await this.enrollmentStateService.finish({
              enrollmentId: enrollment.id,
              outcome: {
                status:
                  dispatchResult.reason === 'SUPPRESSED'
                    ? 'EXITED_UNSUBSCRIBED'
                    : 'COMPLETED',
                currentStepId: step.id,
                exitReason: dispatchResult.reason,
                context,
                stepHistory,
              },
            });
            await this.refreshCampaignProgress({
              workspaceId: data.workspaceId,
              campaignId: campaign.id,
            });

            return;
          }
        } else {
          if (
            isDefined(dispatchResult.headerMessageId) ||
            isDefined(dispatchResult.messageThreadId)
          ) {
            context = {
              ...context,
              stepThreads: {
                ...context.stepThreads,
                [step.id]: {
                  messageId: dispatchResult.messageId ?? null,
                  headerMessageId: dispatchResult.headerMessageId ?? null,
                  messageThreadId: dispatchResult.messageThreadId ?? null,
                },
              },
            };
          }

          stepHistory.push({
            stepId: step.id,
            stepType: step.type,
            status: 'COMPLETED',
            enteredAt,
            finishedAt: new Date().toISOString(),
            deliveryId: dispatchResult.deliveryId,
          });
        }

        currentStepId = step.nextStepIds[0] ?? null;
        currentPhase = null;
        resumedPurpose = undefined;

        const saved = await this.enrollmentStateService.saveProgress({
          enrollmentId: enrollment.id,
          progress: {
            status: 'ACTIVE',
            currentStepId,
            currentStepPhase: null,
            nextExecutionAt: null,
            context,
            stepHistory,
          },
        });

        await this.statisticsService
          .scheduleRefresh({
            workspaceId: data.workspaceId,
            campaignId: campaign.id,
          })
          .catch(() => undefined);

        if (saved !== 'SAVED') {
          return;
        }
      }

      // Yield after MAX_SYNCHRONOUS_STEPS_PER_JOB to prevent starving other workspaces.
      await this.enrollmentQueueService.queueAdvance({
        workspaceId: data.workspaceId,
        enrollmentId: enrollment.id,
      });
    }, authContext);
  }

  private async dispatchOutboundStep({
    workspaceId,
    campaign,
    enrollment,
    step,
    person,
    schedule,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
    enrollment: CampaignEnrollmentWorkspaceEntity;
    step: Exclude<CampaignStep, { type: 'CONDITION' | 'WORKFLOW_ACTION' }>;
    person: PersonWorkspaceEntity;
    schedule: CampaignSendingSchedule;
  }) {
    switch (step.type) {
      case 'SEND_EMAIL':
        return this.stepDispatchService.dispatchSendEmailStep({
          workspaceId,
          campaign,
          enrollment,
          step,
          person,
          schedule,
        });

      case 'SEND_LINKEDIN_CONNECTION':
        return this.stepDispatchService.dispatchLinkedInConnectionStep({
          workspaceId,
          campaign,
          enrollment,
          step,
          person,
          schedule,
        });

      case 'SEND_LINKEDIN_DM':
        return this.stepDispatchService.dispatchLinkedInDmStep({
          workspaceId,
          campaign,
          enrollment,
          step,
          person,
          schedule,
        });
    }
  }

  private async armWorkflowRunWakeUp({
    workspaceId,
    campaignId,
    enrollmentId,
    stepId,
    workflowRunId,
    pollCount,
    context,
    stepHistory,
  }: {
    workspaceId: string;
    campaignId: string;
    enrollmentId: string;
    stepId: string;
    workflowRunId: string;
    pollCount: number;
    context: CampaignEnrollmentContext;
    stepHistory: CampaignEnrollmentStepHistoryEntry[];
  }): Promise<void> {
    const resumeAt = new Date(
      Date.now() +
        WORKFLOW_RUN_POLL_DELAYS_MS[
          Math.min(pollCount, WORKFLOW_RUN_POLL_DELAYS_MS.length - 1)
        ],
    );

    const pendingWorkflowRun = {
      stepId,
      workflowRunId,
      pollCount,
      startedAt:
        context.pendingWorkflowRun?.startedAt ?? new Date().toISOString(),
    };

    const saved = await this.enrollmentStateService.saveProgress({
      enrollmentId,
      progress: {
        status: 'WAITING_DELAY',
        currentStepId: stepId,
        currentStepPhase: 'EXECUTING',
        nextExecutionAt: resumeAt,
        context: { ...context, pendingWorkflowRun },
        stepHistory,
      },
    });

    if (saved === 'EXITED') {
      await this.workflowActionService.stopRun({
        workspaceId,
        context: { ...context, pendingWorkflowRun },
      });
    }

    if (saved !== 'SAVED') {
      return;
    }

    await this.pendingWakeUpService.arm({
      workspaceId,
      owner: {
        type: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
        id: enrollmentId,
        key: `${stepId}:run`,
      },
      condition: { type: 'TIME', resumeAt: resumeAt.toISOString() },
      payload: { campaignId, stepId },
    });
  }

  async clearCampaignWakeQueue({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<void> {
    await this.sendPacerService.clearCampaignWakeQueue({
      workspaceId,
      campaignId,
    });
  }

  private async armSendSlotWakeUp({
    workspaceId,
    campaignId,
    enrollmentId,
    stepId,
    resumeAt,
    wakeUpPurpose,
    context,
    stepHistory,
  }: {
    workspaceId: string;
    campaignId: string;
    enrollmentId: string;
    stepId: string;
    resumeAt: Date;
    wakeUpPurpose?: 'SEND_SLOT' | 'SEND_SLOT_RETRY';
    context: CampaignEnrollmentContext;
    stepHistory: CampaignEnrollmentStepHistoryEntry[];
  }): Promise<void> {
    const saved = await this.enrollmentStateService.saveProgress({
      enrollmentId,
      progress: {
        status: 'WAITING_SEND_SLOT',
        currentStepId: stepId,
        currentStepPhase: 'WAITING_SEND_SLOT',
        nextExecutionAt: resumeAt,
        context,
        stepHistory,
      },
    });

    if (saved !== 'SAVED') {
      return;
    }

    await this.pendingWakeUpService.arm({
      workspaceId,
      owner: {
        type: CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
        id: enrollmentId,
        key: `${stepId}:slot`,
      },
      condition: {
        type: 'TIME',
        resumeAt: resumeAt.toISOString(),
      },
      payload: {
        campaignId,
        stepId,
        // Without a reservation the wake-up goes back through the pacer.
        ...(isDefined(wakeUpPurpose) ? { purpose: wakeUpPurpose } : {}),
      },
    });
  }

  private async completeEnrollment({
    workspaceId,
    enrollment,
    campaignId,
    context,
    stepHistory,
    completedAt,
  }: {
    workspaceId: string;
    enrollment: CampaignEnrollmentWorkspaceEntity;
    campaignId: string;
    context: CampaignEnrollmentContext;
    stepHistory: CampaignEnrollmentStepHistoryEntry[];
    completedAt?: Date;
  }): Promise<void> {
    await this.enrollmentStateService.finish({
      enrollmentId: enrollment.id,
      outcome: {
        status: 'COMPLETED',
        currentStepId: null,
        context,
        stepHistory,
        ...(isDefined(completedAt) ? { completedAt } : {}),
      },
    });

    await this.refreshCampaignProgress({ workspaceId, campaignId });
  }

  async refreshCampaignProgress({
    workspaceId,
    campaignId,
  }: {
    workspaceId: string;
    campaignId: string;
  }): Promise<void> {
    const enrollmentRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
        CampaignEnrollmentWorkspaceEntity,
        { shouldSkipEventEmission: true },
      );

    const hasRemaining = await enrollmentRepo.existsBy({
      campaignId,
      status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
    });

    const enrollments = await enrollmentRepo.find({
      where: { campaignId },
      select: ['status', 'repliedAt'],
    });

    const enrolledCount = enrollments.length;
    const activeEnrollmentCount = enrollments.filter((row) =>
      NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES.includes(row.status),
    ).length;
    const completedEnrollmentCount = enrollments.filter(
      (row) => row.status === 'COMPLETED',
    ).length;
    const repliedCount = enrollments.filter(
      (row) => isDefined(row.repliedAt) || row.status === 'EXITED_REPLIED',
    ).length;
    const unsubscribedCount = enrollments.filter(
      (row) => row.status === 'EXITED_UNSUBSCRIBED',
    ).length;
    const replyRate =
      enrolledCount > 0
        ? Math.round((repliedCount / enrolledCount) * 1000) / 10
        : 0;

    const campaignRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
        MessageCampaignWorkspaceEntity,
        { shouldSkipEventEmission: true },
      );

    await campaignRepo.update(campaignId, {
      enrolledCount,
      activeEnrollmentCount,
      completedEnrollmentCount,
      repliedCount,
      replyRate,
      unsubscribedCount,
    });

    if (!hasRemaining && enrolledCount > 0) {
      // Emits so an open campaign page sees it complete.
      const completionRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageCampaignWorkspaceEntity,
        );

      // A continuous campaign stays open for people who join the list later.
      await completionRepo.update(
        {
          id: campaignId,
          status: In([
            MessageCampaignStatus.ACTIVE,
            MessageCampaignStatus.PAUSED,
          ]),
          enrollmentMode: 'AT_LAUNCH',
        },
        { status: MessageCampaignStatus.COMPLETED, sentAt: new Date() },
      );
    }

    await this.statisticsService
      .scheduleRefresh({ workspaceId, campaignId })
      .catch((error) => {
        this.logger.warn(
          `Failed scheduling stats refresh for sequence campaign ${campaignId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  private getStepRotationGroupId(step: CampaignStep): string | null {
    if (step.type === 'SEND_EMAIL') {
      if (
        step.settings.senderType === 'ROTATION_GROUP' &&
        isDefined(step.settings.rotationGroupId) &&
        step.settings.rotationGroupId.trim().length > 0
      ) {
        return step.settings.rotationGroupId.trim();
      }

      return null;
    }

    if (
      step.type === 'SEND_LINKEDIN_CONNECTION' ||
      step.type === 'SEND_LINKEDIN_DM'
    ) {
      if (
        isDefined(step.settings.rotationGroupId) &&
        step.settings.rotationGroupId.trim().length > 0
      ) {
        return step.settings.rotationGroupId.trim();
      }

      return null;
    }

    return null;
  }

  private async resolveRotationSenderForStep({
    workspaceId,
    step,
    rotationGroupId,
    context,
    recipientEmail,
    now,
  }: {
    workspaceId: string;
    step: CampaignStep;
    rotationGroupId: string;
    context: CampaignEnrollmentContext;
    recipientEmail?: string | null;
    now: Date;
  }): Promise<
    | { status: 'SELECTED'; sender: CampaignEnrollmentAssignedSender }
    | { status: 'DEFER'; retryAt: Date; reason: string }
    | { status: 'UNAVAILABLE'; reason: string }
  > {
    if (!this.communicationRotationService) {
      return {
        status: 'UNAVAILABLE',
        reason: 'Communication rotation service is not available',
      };
    }

    const expectedChannelKind =
      step.type === 'SEND_EMAIL'
        ? CommunicationChannelKind.EMAIL
        : CommunicationChannelKind.LINKEDIN;

    const actionKind =
      step.type === 'SEND_EMAIL'
        ? 'EMAIL'
        : step.type === 'SEND_LINKEDIN_CONNECTION'
          ? 'LINKEDIN_CONNECTION'
          : 'LINKEDIN_DM';

    const replyParentSender =
      step.type === 'SEND_EMAIL' &&
      isDefined(step.settings.replyToPreviousStepId)
        ? context.stepSenders?.[step.settings.replyToPreviousStepId]
        : undefined;
    const rawSticky =
      replyParentSender ?? context.assignedSenders?.[rotationGroupId];
    const stickySender = isDefined(rawSticky)
      ? {
          ...rawSticky,
          fromAddress: rawSticky.fromAddress ?? null,
        }
      : null;

    return this.communicationRotationService.selectSender({
      workspaceId,
      rotationGroupId,
      expectedChannelKind,
      actionKind,
      stickySender,
      recipientEmail,
      now,
    });
  }
}
