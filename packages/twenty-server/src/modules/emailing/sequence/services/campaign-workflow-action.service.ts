import { forwardRef, Inject, Injectable } from '@nestjs/common';

import {
  type CampaignEnrollmentContext,
  type CampaignWorkflowActionStep,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { StepStatus } from 'twenty-shared/workflow';
import { v5 as uuidv5 } from 'uuid';

import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { CoreWorkflowListService } from 'src/engine/core-modules/workflow/services/core-workflow-list.service';
import { CAMPAIGN_WORKFLOW_RUN_ID_NAMESPACE } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { type PersonWorkspaceEntity } from 'src/modules/person/standard-objects/person.workspace-entity';
import { WorkflowRunStatus } from 'src/modules/workflow/common/standard-objects/workflow-run.workspace-entity';
import { type WorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';
import { RunWorkflowJob } from 'src/modules/workflow/workflow-runner/jobs/run-workflow.job';
import { type RunWorkflowJobData } from 'src/modules/workflow/workflow-runner/types/run-workflow-job-data.type';
import { buildRunWorkflowJobOptions } from 'src/modules/workflow/workflow-runner/utils/build-run-workflow-job-options.util';
import { WorkflowRunJobScopeWorkspaceService } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run-job-scope.workspace-service';
import { WorkflowRunWorkspaceService } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run.workspace-service';
import { type WorkflowTrigger } from 'src/modules/workflow/workflow-trigger/types/workflow-trigger.type';
import { buildWorkflowRunTriggerContext } from 'src/modules/workflow/workflow-trigger/utils/build-workflow-run-trigger-context.util';

type CampaignWorkflowActionOutcome =
  | { outcome: 'PENDING' }
  | { outcome: 'SUCCEEDED'; result: object | null }
  | { outcome: 'FILTERED_OUT' }
  | { outcome: 'FAILED'; error: string };

@Injectable()
export class CampaignWorkflowActionService {
  constructor(
    @Inject(forwardRef(() => CoreWorkflowListService))
    private readonly coreWorkflowListService: CoreWorkflowListService,
    private readonly workflowRunWorkspaceService: WorkflowRunWorkspaceService,
    private readonly workflowRunJobScopeWorkspaceService: WorkflowRunJobScopeWorkspaceService,
    @InjectMessageQueue(MessageQueue.workflowQueue)
    private readonly workflowQueueService: MessageQueueService,
  ) {}

  // The run id is derived from the enrollment and step so a retried job reuses the run.
  async startRun({
    workspaceId,
    coreWorkflowId,
    campaignName,
    enrollmentId,
    step,
    person,
    context,
  }: {
    workspaceId: string;
    coreWorkflowId: string;
    campaignName: string | null;
    enrollmentId: string;
    step: CampaignWorkflowActionStep;
    person: PersonWorkspaceEntity;
    context: CampaignEnrollmentContext;
  }): Promise<string> {
    const workflowRunId = uuidv5(
      `${enrollmentId}:${step.id}`,
      CAMPAIGN_WORKFLOW_RUN_ID_NAMESPACE,
    );
    const existingRun = await this.workflowRunWorkspaceService.getWorkflowRun({
      workflowRunId,
      workspaceId,
    });

    if (isDefined(existingRun)) {
      if (existingRun.status === WorkflowRunStatus.ENQUEUED) {
        await this.enqueueRun({ workspaceId, workflowRunId });
      }

      return workflowRunId;
    }

    const { startedBy } = context;

    if (!isDefined(startedBy)) {
      throw new Error('No user to run this action as');
    }

    const [workflow] =
      await this.coreWorkflowListService.findManyWithCurrentVersions({
        workspaceId,
        coreWorkflowIds: [coreWorkflowId],
        callerApplication: undefined,
      });
    const version = workflow?.currentVersion;

    if (!isDefined(version)) {
      throw new Error('The campaign workflow no longer exists');
    }

    const [actionStep, ...loopBodySteps] = step.settings
      .actionSteps as unknown as WorkflowAction[];
    const { payload, createdBy } = buildWorkflowRunTriggerContext({
      workspaceMember: {
        id: startedBy.workspaceMemberId,
        name: {
          firstName: startedBy.firstName,
          lastName: startedBy.lastName,
        },
      },
      payload: person,
    });

    await this.workflowRunWorkspaceService.createCoreWorkflowRun({
      workflowRunId,
      workspaceId,
      coreWorkflowId,
      coreWorkflowVersionId: version.id,
      workflowName: campaignName,
      trigger: {
        ...(version.trigger as unknown as WorkflowTrigger),
        nextStepIds: [actionStep.id],
      },
      steps: [{ ...actionStep, nextStepIds: [] }, ...loopBodySteps],
      createdBy,
      identity: {
        authority: {
          type: 'workspaceMember',
          workspaceMemberId: startedBy.workspaceMemberId,
        },
        limits: [],
      },
      status: WorkflowRunStatus.ENQUEUED,
      triggerPayload: payload,
    });

    const earlierStepInfos = Object.fromEntries(
      Object.entries(context.stepResults ?? {}).map(([stepId, result]) => [
        stepId,
        { status: StepStatus.SUCCESS, result },
      ]),
    );

    await this.workflowRunWorkspaceService.updateWorkflowRunStepInfos({
      workflowRunId,
      workspaceId,
      stepInfos: earlierStepInfos,
    });

    await this.enqueueRun({ workspaceId, workflowRunId });

    return workflowRunId;
  }

  async readRun({
    workspaceId,
    workflowRunId,
    stepId,
  }: {
    workspaceId: string;
    workflowRunId: string;
    stepId: string;
  }): Promise<CampaignWorkflowActionOutcome> {
    const workflowRun = await this.workflowRunWorkspaceService.getWorkflowRun({
      workflowRunId,
      workspaceId,
    });

    if (!isDefined(workflowRun)) {
      return { outcome: 'FAILED', error: 'The workflow run no longer exists' };
    }

    const stepInfo = workflowRun.state?.stepInfos?.[stepId];

    if (workflowRun.status === WorkflowRunStatus.COMPLETED) {
      return stepInfo?.status === StepStatus.STOPPED
        ? { outcome: 'FILTERED_OUT' }
        : { outcome: 'SUCCEEDED', result: stepInfo?.result ?? null };
    }

    if (
      workflowRun.status === WorkflowRunStatus.FAILED ||
      workflowRun.status === WorkflowRunStatus.STOPPED
    ) {
      return {
        outcome: 'FAILED',
        error: String(
          stepInfo?.error ??
            workflowRun.state?.workflowRunError ??
            'The workflow run was stopped',
        ),
      };
    }

    return { outcome: 'PENDING' };
  }

  async stopRun({
    workspaceId,
    context,
  }: {
    workspaceId: string;
    context: CampaignEnrollmentContext | null | undefined;
  }): Promise<void> {
    const workflowRunId = context?.pendingWorkflowRun?.workflowRunId;

    if (!isDefined(workflowRunId)) {
      return;
    }

    const workflowRun = await this.workflowRunWorkspaceService.getWorkflowRun({
      workflowRunId,
      workspaceId,
    });

    if (
      workflowRun?.status !== WorkflowRunStatus.ENQUEUED &&
      workflowRun?.status !== WorkflowRunStatus.RUNNING
    ) {
      return;
    }

    await this.workflowRunWorkspaceService.endWorkflowRun({
      workflowRunId,
      workspaceId,
      status: WorkflowRunStatus.STOPPED,
    });
  }

  private async enqueueRun({
    workspaceId,
    workflowRunId,
  }: {
    workspaceId: string;
    workflowRunId: string;
  }): Promise<void> {
    await this.workflowQueueService.add<RunWorkflowJobData>(
      RunWorkflowJob.name,
      { workspaceId, workflowRunId },
      buildRunWorkflowJobOptions({
        workflowRunId,
        scope:
          await this.workflowRunJobScopeWorkspaceService.resolveForWorkflowRun({
            workspaceId,
            workflowRunId,
          }),
      }),
    );
  }
}
