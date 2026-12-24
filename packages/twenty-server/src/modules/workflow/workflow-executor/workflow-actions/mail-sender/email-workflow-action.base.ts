import { isNonEmptyString } from '@sniptt/guards';
import { CommunicationChannelKind, EmailOperation } from 'twenty-shared/types';
import { type WorkflowRunStepLog } from 'twenty-shared/workflow';

import {
  canConnectedAccountPerformEmailOperation,
  type EmailDocument,
  EMPTY_EMAIL_DOCUMENT,
  isDefined,
  isValidUuid,
  parseJson,
  resolveInput as resolveWorkflowInput,
} from 'twenty-shared/utils';
import { IsNull, type Repository } from 'typeorm';

import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { type CommunicationRotationService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation.service';
import { type ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import {
  WorkflowStepExecutorException,
  WorkflowStepExecutorExceptionCode,
} from 'src/modules/workflow/workflow-executor/exceptions/workflow-step-executor.exception';
import { WorkflowExecutionContextService } from 'src/modules/workflow/workflow-executor/services/workflow-execution-context.service';
import {
  type WorkflowActionInput,
  type WorkflowRunInfo,
} from 'src/modules/workflow/workflow-executor/types/workflow-action-input.type';
import { type WorkflowActionOutput } from 'src/modules/workflow/workflow-executor/types/workflow-action-output.type';
import { buildWorkflowActorMetadata } from 'src/modules/workflow/workflow-executor/utils/build-workflow-actor-metadata.util';
import { findStepOrThrow } from 'src/modules/workflow/workflow-executor/utils/find-step-or-throw.util';
import { getUserFromAuthContext } from 'src/modules/workflow/workflow-executor/utils/get-user-from-auth-context.util';
import { type WorkflowStepTool } from 'src/modules/workflow/workflow-executor/workflow-actions/tool-backed/types/workflow-step-tool.type';
import { type WorkflowSendEmailActionInput } from 'src/modules/workflow/workflow-executor/workflow-actions/mail-sender/types/workflow-send-email-action-input.type';
import { buildEmailStepLog } from 'src/modules/workflow/workflow-executor/workflow-actions/mail-sender/utils/build-email-step-log.util';
import { resolveEmailBody } from 'src/modules/workflow/workflow-executor/workflow-actions/mail-sender/utils/resolve-email-body.util';
import { resolveFileReferences } from 'src/engine/core-modules/file/utils/resolve-file-references.util';
import { ToolBackedWorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/tool-backed/tool-backed.workflow-action';
import { WorkflowRunStepLogWorkspaceService } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run-step-log.workspace-service';
import { type WorkspaceMemberWorkspaceEntity } from 'src/modules/workspace-member/standard-objects/workspace-member.workspace-entity';

export abstract class EmailWorkflowActionBase extends ToolBackedWorkflowAction<WorkflowSendEmailActionInput> {
  protected constructor(
    loggerName: string,
    workflowRunStepLogService: WorkflowRunStepLogWorkspaceService,
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly connectedAccountRepository: Repository<ConnectedAccountEntity>,
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    private readonly workflowExecutionContextService: WorkflowExecutionContextService,
    private readonly communicationRotationService?: CommunicationRotationService,
  ) {
    super(loggerName, workflowRunStepLogService);
  }

  protected abstract getMode(): EmailOperation;

  protected abstract override getTool(): WorkflowStepTool;

  // The sender is the account picked in the step, so the run is not held to the acting member's own mailboxes
  protected override executeTool(
    toolInput: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    return this.getTool().executeWorkflowStep(toolInput, context);
  }

  protected override async preprocessInput(
    rawInput: WorkflowSendEmailActionInput,
    context: Record<string, unknown>,
  ): Promise<WorkflowSendEmailActionInput> {
    return {
      ...rawInput,
      files: resolveFileReferences(rawInput.files, context),
    };
  }

  protected override async toToolInput(
    resolvedInput: WorkflowSendEmailActionInput,
  ): Promise<ToolInput> {
    return {
      ...resolvedInput,
      body: parseJson<EmailDocument>(resolvedInput.body),
    };
  }

  // The body is resolved inside its document so variables are escaped per string context
  protected override resolveInput(
    input: WorkflowSendEmailActionInput,
    context: Record<string, unknown>,
  ): WorkflowSendEmailActionInput {
    const { body, ...inputWithoutBody } = input;

    return {
      ...(resolveWorkflowInput(
        inputWithoutBody,
        context,
      ) as typeof inputWithoutBody),
      // Blank bodies stay valid until the 2-59 backfill reaches them, and in runs that snapshot their steps
      body: JSON.stringify(
        isNonEmptyString(body?.trim())
          ? resolveEmailBody({ body: body, context: context })
          : EMPTY_EMAIL_DOCUMENT,
      ),
    };
  }

  protected override async buildToolExecutionContext(
    runInfo: WorkflowRunInfo,
  ): Promise<ToolExecutionContext> {
    const executionContext =
      await this.workflowExecutionContextService.getExecutionContext(runInfo);

    return {
      workspaceId: runInfo.workspaceId,
      actorMetadata: buildWorkflowActorMetadata(executionContext),
      ...getUserFromAuthContext(executionContext.authContext),
    };
  }

  override async execute(
    actionInput: WorkflowActionInput,
  ): Promise<WorkflowActionOutput> {
    if (this.getMode() !== EmailOperation.SEND) {
      return super.execute(actionInput);
    }

    const step = findStepOrThrow({
      stepId: actionInput.currentStepId,
      steps: actionInput.steps,
    });

    this.assertStep(step);

    const rawInput = step.settings.input as WorkflowSendEmailActionInput;
    const resolvedRotationGroupId = isDefined(rawInput.rotationGroupId)
      ? resolveWorkflowInput(rawInput.rotationGroupId, actionInput.context)
      : undefined;

    if (
      !isNonEmptyString(resolvedRotationGroupId) ||
      !isValidUuid(resolvedRotationGroupId)
    ) {
      return super.execute(actionInput);
    }

    if (!this.communicationRotationService) {
      throw new WorkflowStepExecutorException(
        'Communication rotation service is not available',
        WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
      );
    }

    const resolvedTo = isDefined(rawInput.recipients?.to)
      ? resolveWorkflowInput(rawInput.recipients.to, actionInput.context)
      : undefined;
    const recipientEmail =
      typeof resolvedTo === 'string'
        ? resolvedTo.split(',')[0]?.trim() || null
        : null;

    const selection = await this.communicationRotationService.selectSender({
      workspaceId: actionInput.runInfo.workspaceId,
      rotationGroupId: resolvedRotationGroupId,
      expectedChannelKind: CommunicationChannelKind.EMAIL,
      actionKind: 'EMAIL',
      recipientEmail,
    });

    if (selection.status === 'DEFER') {
      throw new WorkflowStepExecutorException(
        `No accounts in this rotation group are currently available (${selection.reason}); next retry at ${selection.retryAt.toISOString()}`,
        WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
      );
    }

    if (selection.status !== 'SELECTED') {
      throw new WorkflowStepExecutorException(
        selection.reason,
        WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
      );
    }

    const fromAddress =
      selection.sender.fromAddress ?? rawInput.fromHandle ?? '';
    const displayName = (selection.sender.displayName ?? fromAddress).trim();
    const [firstName = '', ...restName] = displayName.split(/\s+/);
    const lastName = restName.join(' ');

    // Inject resolved sender into template context before resolveInput so {{sender.*}} tokens
    // are resolved natively with proper HTML/JSON escaping across subjects and TipTap email documents.
    const augmentedContext: Record<string, unknown> = {
      ...actionInput.context,
      sender: {
        displayName,
        firstName,
        lastName,
        email: fromAddress,
        handle: fromAddress,
      },
    };

    const updatedSteps = actionInput.steps.map((candidateStep) =>
      candidateStep.id === step.id
        ? {
            ...candidateStep,
            settings: {
              ...candidateStep.settings,
              input: {
                ...rawInput,
                connectedAccountId: selection.sender.connectedAccountId,
                fromHandle: fromAddress,
                rotationGroupId: undefined,
              },
            },
          }
        : candidateStep,
    ) as WorkflowActionInput['steps'];

    const output = await super.execute({
      ...actionInput,
      steps: updatedSteps,
      context: augmentedContext,
    });

    if (!isDefined(output.error)) {
      await this.communicationRotationService.recordSend({
        workspaceId: actionInput.runInfo.workspaceId,
        messageChannelId: selection.sender.messageChannelId,
      });
    }

    return output;
  }

  protected override async postprocessInput(
    resolvedInput: WorkflowSendEmailActionInput,
    workspaceId: string,
  ): Promise<WorkflowSendEmailActionInput> {
    if (!isDefined(resolvedInput.connectedAccountId)) {
      return resolvedInput;
    }

    const connectedAccountId = await this.resolveSenderConnectedAccountId(
      resolvedInput.connectedAccountId,
      workspaceId,
    );

    return { ...resolvedInput, connectedAccountId };
  }

  // The sender is a connected account id or, from a workflow variable, a workspace member id; a member id resolves
  // to that member's first connected account, anything else is returned unchanged
  protected async resolveSenderConnectedAccountId(
    senderId: string,
    workspaceId: string,
  ): Promise<string> {
    if (!isValidUuid(senderId)) {
      return senderId;
    }

    const authContext = buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const workspaceMember = await this.findWorkspaceMemberById(senderId);

      if (!isDefined(workspaceMember)) {
        return senderId;
      }

      const connectedAccountId =
        await this.findFirstConnectedAccountIdByWorkspaceMember(
          workspaceMember,
          workspaceId,
        );

      if (!isDefined(connectedAccountId)) {
        throw new WorkflowStepExecutorException(
          `Workspace member '${senderId}' has no connected account that can ${this.getMode().toLowerCase()} email`,
          WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
        );
      }

      return connectedAccountId;
    }, authContext);
  }

  private async findWorkspaceMemberById(
    workspaceMemberId: string,
  ): Promise<WorkspaceMemberWorkspaceEntity | null> {
    const workspaceMemberRepository =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks<WorkspaceMemberWorkspaceEntity>(
        'workspaceMember',
      );

    return workspaceMemberRepository.findOne({
      where: { id: workspaceMemberId },
    });
  }

  private async findFirstConnectedAccountIdByWorkspaceMember(
    workspaceMember: WorkspaceMemberWorkspaceEntity,
    workspaceId: string,
  ): Promise<string | null> {
    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { userId: workspaceMember.userId, workspaceId },
    });

    if (!isDefined(userWorkspace)) {
      return null;
    }

    const connectedAccounts = await this.connectedAccountRepository.find({
      where: {
        userWorkspaceId: userWorkspace.id,
        workspaceId,
        archivedAt: IsNull(),
      },
      order: { createdAt: 'ASC', id: 'ASC' },
    });

    const operation = this.getMode();

    const emailCapableAccount = connectedAccounts.find((connectedAccount) =>
      canConnectedAccountPerformEmailOperation({ connectedAccount, operation }),
    );

    return emailCapableAccount?.id ?? null;
  }

  protected buildStepLog({
    input,
    output,
    durationMs,
  }: {
    input: WorkflowSendEmailActionInput;
    output: ToolOutput;
    durationMs: number;
  }): WorkflowRunStepLog {
    return buildEmailStepLog({
      mode: this.getMode(),
      input,
      output,
      durationMs,
    });
  }
}
