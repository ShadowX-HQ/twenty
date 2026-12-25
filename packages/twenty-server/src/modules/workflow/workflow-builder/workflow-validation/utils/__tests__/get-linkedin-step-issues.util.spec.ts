import {
  WorkflowActionType,
  workflowSendLinkedInConnectionActionSettingsSchema,
  workflowSendLinkedInDmActionSettingsSchema,
} from 'twenty-shared/workflow';

import { getLinkedInStepIssues } from 'src/modules/workflow/workflow-builder/workflow-validation/utils/get-linkedin-step-issues.util';
import {
  type WorkflowSendLinkedInConnectionAction,
  type WorkflowSendLinkedInDmAction,
} from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';

const BASE_ERROR_HANDLING = {
  retryOnFailure: { value: 0 },
  continueOnFailure: { value: false },
};

const buildConnectionStep = (
  input: Partial<WorkflowSendLinkedInConnectionAction['settings']['input']>,
): WorkflowSendLinkedInConnectionAction => ({
  id: 'step-1',
  name: 'Send connection',
  type: WorkflowActionType.SEND_LINKEDIN_CONNECTION,
  valid: true,
  settings: {
    input: {
      messageChannelId: '',
      ...input,
    },
    outputSchema: {},
    errorHandlingOptions: BASE_ERROR_HANDLING,
  },
});

const buildDmStep = (
  input: Partial<WorkflowSendLinkedInDmAction['settings']['input']>,
): WorkflowSendLinkedInDmAction => ({
  id: 'step-2',
  name: 'Send DM',
  type: WorkflowActionType.SEND_LINKEDIN_DM,
  valid: true,
  settings: {
    input: {
      messageChannelId: '',
      message: '',
      ...input,
    },
    outputSchema: {},
    errorHandlingOptions: BASE_ERROR_HANDLING,
  },
});

describe('getLinkedInStepIssues', () => {
  it('accepts a connection step with messageChannelId and recipientPersonId', () => {
    expect(
      getLinkedInStepIssues({
        step: buildConnectionStep({
          messageChannelId: 'channel-1',
          recipientPersonId: 'person-1',
        }),
      }),
    ).toEqual([]);
  });

  it('accepts a connection step with rotationGroupId and recipientLinkedInUrl', () => {
    expect(
      getLinkedInStepIssues({
        step: buildConnectionStep({
          rotationGroupId: 'group-1',
          recipientLinkedInUrl: 'https://www.linkedin.com/in/ada',
        }),
      }),
    ).toEqual([]);
  });

  it('accepts variable references for sender, recipient, and DM message', () => {
    expect(
      getLinkedInStepIssues({
        step: buildDmStep({
          messageChannelId: '{{trigger.channelId}}',
          recipientLinkedInUrl: '{{trigger.linkedInUrl}}',
          message: '{{trigger.message}}',
        }),
      }),
    ).toEqual([]);
  });

  it('reports missing sender and recipient for a blank connection step', () => {
    expect(
      getLinkedInStepIssues({
        step: buildConnectionStep({
          messageChannelId: '   ',
          rotationGroupId: undefined,
          recipientPersonId: '',
          recipientLinkedInUrl: '  ',
        }),
      }),
    ).toEqual([
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-1',
        path: 'settings.input.messageChannelId',
      }),
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-1',
        path: 'settings.input.recipientPersonId',
      }),
    ]);
  });

  it('reports missing message for a DM step', () => {
    expect(
      getLinkedInStepIssues({
        step: buildDmStep({
          messageChannelId: 'channel-1',
          recipientPersonId: 'person-1',
          message: '   ',
        }),
      }),
    ).toEqual([
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-2',
        path: 'settings.input.message',
      }),
    ]);
  });

  it('rejects unknown input keys via strictObject schemas', () => {
    expect(
      workflowSendLinkedInConnectionActionSettingsSchema.safeParse({
        input: {
          messageChannelId: 'channel-1',
          recipientPersonId: 'person-1',
          unexpectedKey: true,
        },
        outputSchema: {},
        errorHandlingOptions: BASE_ERROR_HANDLING,
      }).success,
    ).toBe(false);

    expect(
      workflowSendLinkedInDmActionSettingsSchema.safeParse({
        input: {
          messageChannelId: 'channel-1',
          recipientPersonId: 'person-1',
          message: 'Hello',
          unexpectedKey: true,
        },
        outputSchema: {},
        errorHandlingOptions: BASE_ERROR_HANDLING,
      }).success,
    ).toBe(false);
  });
});
