import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { ConnectedAccountProvider } from 'twenty-shared/types';
import { EMPTY_EMAIL_DOCUMENT } from 'twenty-shared/utils';
import { WorkflowActionType } from 'twenty-shared/workflow';
import { SendEmailTool } from 'src/engine/core-modules/tool/tools/email-tool/send-email-tool';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { CommunicationRotationService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation.service';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { WorkflowExecutionContextService } from 'src/modules/workflow/workflow-executor/services/workflow-execution-context.service';
import { SendEmailWorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/mail-sender/send-email.workflow-action';
import { type WorkflowActionSettings } from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action-settings.type';
import { type WorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';
import { WorkflowRunStepLogWorkspaceService } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run-step-log.workspace-service';

const baseSettings: WorkflowActionSettings = {
  outputSchema: {},
  errorHandlingOptions: {
    retryOnFailure: { value: 0 },
    continueOnFailure: { value: false },
  },
  input: {},
};

const emailInput = {
  connectedAccountId: 'account-1',
  recipients: { to: 'test@example.com' },
  subject: 'Test',
};

const buildSendEmailStep = (input: Record<string, unknown>): WorkflowAction =>
  ({
    id: 'step-1',
    type: WorkflowActionType.SEND_EMAIL,
    name: 'Send Email',
    valid: true,
    settings: { ...baseSettings, input },
  }) as WorkflowAction;

const WORKSPACE_MEMBER_ID = '20202020-2222-4222-8222-222222222222';
const USER_WORKSPACE_ID = '20202020-3333-4333-8333-333333333333';
const MEMBER_ACCOUNT_ID = '20202020-5555-4555-8555-555555555555';
const ROTATION_GROUP_ID = '20202020-6666-4666-8666-666666666666';
const ROTATION_CHANNEL_ID = '20202020-7777-4777-8777-777777777777';

describe('SendEmailWorkflowAction', () => {
  let action: SendEmailWorkflowAction;
  let mockSendEmailTool: jest.Mocked<
    Pick<SendEmailTool, 'execute' | 'executeWorkflowStep'>
  >;
  let connectedAccountRepository: { find: jest.Mock };
  let userWorkspaceRepository: { findOne: jest.Mock };
  let workspaceMemberRepository: { findOne: jest.Mock };
  let mockCommunicationRotationService: {
    selectSender: jest.Mock;
    recordSend: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    mockSendEmailTool = {
      execute: jest.fn(),
      executeWorkflowStep: jest.fn().mockResolvedValue({
        result: { success: true },
        error: undefined,
      }),
    };
    connectedAccountRepository = { find: jest.fn() };
    userWorkspaceRepository = { findOne: jest.fn() };
    workspaceMemberRepository = { findOne: jest.fn() };
    mockCommunicationRotationService = {
      selectSender: jest.fn(),
      recordSend: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SendEmailWorkflowAction,
        { provide: SendEmailTool, useValue: mockSendEmailTool },
        {
          provide: WorkflowRunStepLogWorkspaceService,
          useValue: { setStepLog: jest.fn() },
        },
        {
          provide: WorkflowExecutionContextService,
          useValue: {
            getExecutionContext: jest.fn().mockResolvedValue({
              authContext: { type: 'application' },
              application: { id: 'application-id' },
              initiator: { workspaceMemberId: null },
              workflowId: 'workflow-id',
              workflowName: 'Churn win-back',
            }),
          },
        },
        {
          provide: WorkspaceOrmManager,
          useValue: {
            executeInWorkspaceContext: jest.fn((callback) => callback()),
            getRepositoryWithoutPermissionChecks: jest
              .fn()
              .mockReturnValue(workspaceMemberRepository),
          },
        },
        {
          provide: getRepositoryToken(ConnectedAccountEntity),
          useValue: connectedAccountRepository,
        },
        {
          provide: getRepositoryToken(UserWorkspaceEntity),
          useValue: userWorkspaceRepository,
        },
        {
          provide: CommunicationRotationService,
          useValue: mockCommunicationRotationService,
        },
      ],
    }).compile();

    action = module.get(SendEmailWorkflowAction);
  });

  const executeWithBody = (body: string | undefined) =>
    action.execute({
      currentStepId: 'step-1',
      steps: [buildSendEmailStep({ ...emailInput, body })],
      context: {
        trigger: {
          name: 'John',
          email: 'john@example.com',
        },
      },
      runInfo: {
        workspaceId: 'workspace-1',
        workflowRunId: 'run-1',
      },
    });

  const executedBody = () =>
    mockSendEmailTool.executeWorkflowStep.mock.calls[0][0].body;

  describe('email body handling', () => {
    it('should prepare TipTap JSON for the shared email compiler', async () => {
      const tipTapBody = JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Hello world' }],
          },
        ],
      });

      await executeWithBody(tipTapBody);

      expect(executedBody()).toEqual(JSON.parse(tipTapBody));
    });

    it('should resolve variableTag nodes inside TipTap JSON before compilation', async () => {
      const tipTapBodyWithVariable = JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'variableTag',
                attrs: { variable: '{{trigger.name}}' },
              },
            ],
          },
        ],
      });

      await executeWithBody(tipTapBodyWithVariable);

      expect(executedBody()).toEqual({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'John' }],
          },
        ],
      });
    });

    it('should resolve workflow variables throughout email blocks', async () => {
      await executeWithBody(
        JSON.stringify({
          type: 'doc',
          content: [
            {
              type: 'button',
              attrs: { href: 'https://example.com/{{trigger.name}}' },
              content: [{ type: 'text', text: 'Open' }],
            },
            {
              type: 'image',
              attrs: {
                src: 'https://example.com/{{trigger.name}}.png',
                alt: 'Portrait of {{trigger.name}}',
              },
            },
            {
              type: 'html',
              attrs: { html: '<p>{{trigger.name}}</p>' },
            },
          ],
        }),
      );

      expect(executedBody()).toEqual({
        type: 'doc',
        content: [
          {
            type: 'button',
            attrs: { href: 'https://example.com/John' },
            content: [{ type: 'text', text: 'Open' }],
          },
          {
            type: 'image',
            attrs: {
              src: 'https://example.com/John.png',
              alt: 'Portrait of John',
            },
          },
          { type: 'html', attrs: { html: '<p>John</p>' } },
        ],
      });
    });

    it('should escape workflow values inserted into raw HTML blocks', async () => {
      const rawHtmlBody = JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'html',
            attrs: { html: '<p>{{trigger.name}}</p>' },
          },
        ],
      });

      await action.execute({
        currentStepId: 'step-1',
        steps: [buildSendEmailStep({ ...emailInput, body: rawHtmlBody })],
        context: { trigger: { name: '<b>John</b>' } },
        runInfo: {
          workspaceId: 'workspace-1',
          workflowRunId: 'run-1',
        },
      });

      expect(executedBody()).toEqual({
        type: 'doc',
        content: [
          {
            type: 'html',
            attrs: { html: '<p>&lt;b&gt;John&lt;/b&gt;</p>' },
          },
        ],
      });
    });

    it('should keep placeholders from resolved values inert', async () => {
      await action.execute({
        currentStepId: 'step-1',
        steps: [
          buildSendEmailStep({
            ...emailInput,
            body: JSON.stringify({
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: '{{trigger.name}}' }],
                },
              ],
            }),
          }),
        ],
        context: {
          trigger: {
            name: '{{trigger.email}}',
            email: 'john@example.com',
          },
        },
        runInfo: {
          workspaceId: 'workspace-1',
          workflowRunId: 'run-1',
        },
      });

      expect(executedBody()).toEqual({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '{{trigger.email}}' }],
          },
        ],
      });
    });

    it('should not run the tool when the body is not an email document', async () => {
      await expect(executeWithBody('<p>Hello</p>')).rejects.toThrow(
        'Invalid email document',
      );

      expect(mockSendEmailTool.executeWorkflowStep).not.toHaveBeenCalled();
    });

    it('should send an empty document when the step has no body', async () => {
      await executeWithBody(undefined);

      expect(executedBody()).toEqual(EMPTY_EMAIL_DOCUMENT);
    });
  });

  describe('sender resolution', () => {
    const executeWithSender = (connectedAccountId: string) =>
      action.execute({
        currentStepId: 'step-1',
        steps: [
          buildSendEmailStep({
            connectedAccountId,
            recipients: { to: 'test@example.com' },
            subject: 'Test',
          }),
        ],
        context: {},
        runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
      });

    it("resolves a workspace member id to the member's first connected account", async () => {
      workspaceMemberRepository.findOne.mockResolvedValue({ userId: 'user-1' });
      userWorkspaceRepository.findOne.mockResolvedValue({
        id: USER_WORKSPACE_ID,
      });
      connectedAccountRepository.find.mockResolvedValue([
        {
          id: MEMBER_ACCOUNT_ID,
          provider: ConnectedAccountProvider.GOOGLE,
          connectionParameters: null,
        },
      ]);

      await executeWithSender(WORKSPACE_MEMBER_ID);

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({ connectedAccountId: MEMBER_ACCOUNT_ID }),
        expect.any(Object),
      );
    });

    it('skips an older application connection and picks the member mailbox', async () => {
      workspaceMemberRepository.findOne.mockResolvedValue({ userId: 'user-1' });
      userWorkspaceRepository.findOne.mockResolvedValue({
        id: USER_WORKSPACE_ID,
      });
      connectedAccountRepository.find.mockResolvedValue([
        {
          id: 'app-connection-id',
          provider: ConnectedAccountProvider.APP,
          connectionParameters: null,
        },
        {
          id: MEMBER_ACCOUNT_ID,
          provider: ConnectedAccountProvider.GOOGLE,
          connectionParameters: null,
        },
      ]);

      await executeWithSender(WORKSPACE_MEMBER_ID);

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({ connectedAccountId: MEMBER_ACCOUNT_ID }),
        expect.any(Object),
      );
    });

    it('skips an imap account with no SMTP configured', async () => {
      workspaceMemberRepository.findOne.mockResolvedValue({ userId: 'user-1' });
      userWorkspaceRepository.findOne.mockResolvedValue({
        id: USER_WORKSPACE_ID,
      });
      connectedAccountRepository.find.mockResolvedValue([
        {
          id: 'imap-without-smtp-id',
          provider: ConnectedAccountProvider.IMAP_SMTP_CALDAV,
          connectionParameters: { IMAP: { host: 'imap.example.com' } },
        },
        {
          id: MEMBER_ACCOUNT_ID,
          provider: ConnectedAccountProvider.GOOGLE,
          connectionParameters: null,
        },
      ]);

      await executeWithSender(WORKSPACE_MEMBER_ID);

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({ connectedAccountId: MEMBER_ACCOUNT_ID }),
        expect.any(Object),
      );
    });

    it('passes the id through unchanged when it is not a workspace member', async () => {
      workspaceMemberRepository.findOne.mockResolvedValue(null);

      await executeWithSender(WORKSPACE_MEMBER_ID);

      expect(connectedAccountRepository.find).not.toHaveBeenCalled();
      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({ connectedAccountId: WORKSPACE_MEMBER_ID }),
        expect.any(Object),
      );
    });

    it('hands the workflow to the email tool as the acting actor', async () => {
      workspaceMemberRepository.findOne.mockResolvedValue(null);

      await executeWithSender(WORKSPACE_MEMBER_ID);

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledTimes(1);
      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          actorMetadata: {
            source: 'WORKFLOW',
            name: 'Churn win-back',
            workspaceMemberId: null,
            context: {
              workflowId: 'workflow-id',
              applicationId: 'application-id',
            },
          },
        }),
      );
    });

    it('forwards the configured from handle to the email tool', async () => {
      await action.execute({
        currentStepId: 'step-1',
        steps: [
          buildSendEmailStep({
            ...emailInput,
            fromHandle: 'sales@company.com',
          }),
        ],
        context: {},
        runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
      });

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({ fromHandle: 'sales@company.com' }),
        expect.any(Object),
      );
    });

    it('resolves workflow variables inside the from handle', async () => {
      await action.execute({
        currentStepId: 'step-1',
        steps: [
          buildSendEmailStep({
            ...emailInput,
            fromHandle: '{{trigger.email}}',
          }),
        ],
        context: { trigger: { email: 'john@example.com' } },
        runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
      });

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({ fromHandle: 'john@example.com' }),
        expect.any(Object),
      );
    });

    it('throws when the workspace member has no connected account', async () => {
      workspaceMemberRepository.findOne.mockResolvedValue({ userId: 'user-1' });
      userWorkspaceRepository.findOne.mockResolvedValue({
        id: USER_WORKSPACE_ID,
      });
      connectedAccountRepository.find.mockResolvedValue([]);

      await expect(executeWithSender(WORKSPACE_MEMBER_ID)).rejects.toThrow(
        `Workspace member '${WORKSPACE_MEMBER_ID}' has no connected account that can send email`,
      );
      expect(mockSendEmailTool.executeWorkflowStep).not.toHaveBeenCalled();
    });
  });

  it('sends from the account picked in the step without holding the run to its own mailboxes', async () => {
    await action.execute({
      currentStepId: 'step-1',
      steps: [buildSendEmailStep(emailInput)],
      context: {},
      runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
    });

    expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
      expect.objectContaining({ connectedAccountId: 'account-1' }),
      expect.any(Object),
    );
    expect(mockSendEmailTool.execute).not.toHaveBeenCalled();
  });

  describe('step type guard', () => {
    it('throws when the current step is not a send-email action', async () => {
      await expect(
        action.execute({
          currentStepId: 'step-1',
          steps: [
            {
              ...buildSendEmailStep(emailInput),
              type: WorkflowActionType.DRAFT_EMAIL,
            } as WorkflowAction,
          ],
          context: {},
          runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
        }),
      ).rejects.toThrow('Step is not a send-email action');

      expect(mockSendEmailTool.executeWorkflowStep).not.toHaveBeenCalled();
    });
  });

  describe('rotation group sender resolution', () => {
    it('resolves {{sender.*}} tokens cleanly across subject and TipTap body with special characters and records send on success', async () => {
      mockCommunicationRotationService.selectSender.mockResolvedValue({
        status: 'SELECTED',
        sender: {
          senderType: 'EMAIL_GROUP',
          messageChannelId: ROTATION_CHANNEL_ID,
          connectedAccountId: MEMBER_ACCOUNT_ID,
          fromAddress: 'alice@acme.com',
          displayName: 'Alice "Ace" <Smith>',
          senderKey: 'email_group:alice@acme.com',
        },
      });
      connectedAccountRepository.find.mockResolvedValue([]);
      workspaceMemberRepository.findOne.mockResolvedValue(null);

      const tipTapBody = JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Best, {{sender.displayName}} ({{sender.firstName}} / {{sender.email}})',
              },
            ],
          },
          {
            type: 'html',
            attrs: { html: '<p>{{sender.displayName}}</p>' },
          },
        ],
      });

      await action.execute({
        currentStepId: 'step-1',
        steps: [
          buildSendEmailStep({
            connectedAccountId: '',
            rotationGroupId: ROTATION_GROUP_ID,
            recipients: { to: 'prospect@example.com' },
            subject: 'Quick note from {{sender.firstName}}',
            body: tipTapBody,
          }),
        ],
        context: {},
        runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
      });

      expect(mockSendEmailTool.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({
          connectedAccountId: MEMBER_ACCOUNT_ID,
          fromHandle: 'alice@acme.com',
          subject: 'Quick note from Alice',
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'Best, Alice "Ace" <Smith> (Alice / alice@acme.com)',
                  },
                ],
              },
              {
                type: 'html',
                attrs: { html: '<p>Alice &quot;Ace&quot; &lt;Smith&gt;</p>' },
              },
            ],
          },
        }),
        expect.any(Object),
      );
      expect(mockCommunicationRotationService.recordSend).toHaveBeenCalledWith({
        workspaceId: 'workspace-1',
        messageChannelId: ROTATION_CHANNEL_ID,
      });
    });

    it('does not record send when SendEmailTool returns an error', async () => {
      mockCommunicationRotationService.selectSender.mockResolvedValue({
        status: 'SELECTED',
        sender: {
          senderType: 'CONNECTED_ACCOUNT',
          messageChannelId: ROTATION_CHANNEL_ID,
          connectedAccountId: MEMBER_ACCOUNT_ID,
          fromAddress: 'alice@acme.com',
          displayName: 'Alice Smith',
          senderKey: `connected_account:${MEMBER_ACCOUNT_ID}`,
        },
      });
      workspaceMemberRepository.findOne.mockResolvedValue(null);
      mockSendEmailTool.executeWorkflowStep.mockResolvedValue({
        success: false,
        message: 'SMTP rejected',
        error: 'SMTP rejected',
      });

      const output = await action.execute({
        currentStepId: 'step-1',
        steps: [
          buildSendEmailStep({
            connectedAccountId: '',
            rotationGroupId: ROTATION_GROUP_ID,
            recipients: { to: 'prospect@example.com' },
            subject: 'Hello',
          }),
        ],
        context: {},
        runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
      });

      expect(output.error).toBe('SMTP rejected');
      expect(
        mockCommunicationRotationService.recordSend,
      ).not.toHaveBeenCalled();
    });

    it('throws a clear error including retryAt when rotation group is deferred', async () => {
      const retryAt = new Date('2026-12-10T00:00:00.000Z');

      mockCommunicationRotationService.selectSender.mockResolvedValue({
        status: 'DEFER',
        reason: 'ALL_ACCOUNTS_TEMPORARILY_UNAVAILABLE',
        retryAt,
      });

      await expect(
        action.execute({
          currentStepId: 'step-1',
          steps: [
            buildSendEmailStep({
              connectedAccountId: '',
              rotationGroupId: ROTATION_GROUP_ID,
              recipients: { to: 'prospect@example.com' },
              subject: 'Hello',
            }),
          ],
          context: {},
          runInfo: { workspaceId: 'workspace-1', workflowRunId: 'run-1' },
        }),
      ).rejects.toThrow(
        'No accounts in this rotation group are currently available (ALL_ACCOUNTS_TEMPORARILY_UNAVAILABLE); next retry at 2026-12-10T00:00:00.000Z',
      );
      expect(mockSendEmailTool.executeWorkflowStep).not.toHaveBeenCalled();
      expect(
        mockCommunicationRotationService.recordSend,
      ).not.toHaveBeenCalled();
    });
  });
});
