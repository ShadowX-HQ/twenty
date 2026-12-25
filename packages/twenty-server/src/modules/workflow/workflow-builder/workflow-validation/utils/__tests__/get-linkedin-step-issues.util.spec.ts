import { WorkflowActionType } from 'twenty-shared/workflow';

import { getLinkedInStepIssues } from 'src/modules/workflow/workflow-builder/workflow-validation/utils/get-linkedin-step-issues.util';
import {
  type WorkflowSendLinkedInConnectionAction,
  type WorkflowSendLinkedInDmAction,
} from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';

const CHANNEL_ID = '11111111-1111-4111-8111-111111111111';
const ROTATION_GROUP_ID = '22222222-2222-4222-8222-222222222222';
const PERSON_ID = '33333333-3333-4333-8333-333333333333';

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
          messageChannelId: CHANNEL_ID,
          rotationGroupId: null,
          recipientPersonId: PERSON_ID,
        }),
      }),
    ).toEqual([]);
  });

  it('accepts a connection step with rotationGroupId and recipientLinkedInUrl', () => {
    expect(
      getLinkedInStepIssues({
        step: buildConnectionStep({
          rotationGroupId: ROTATION_GROUP_ID,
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
          rotationGroupId: '{{trigger.rotationGroupId}}',
          recipientPersonId: '{{trigger.personId}}',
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
          rotationGroupId: null,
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

  it('reports missing sender, recipient, and message for a blank DM step', () => {
    expect(
      getLinkedInStepIssues({
        step: buildDmStep({
          messageChannelId: '',
          rotationGroupId: null,
          recipientPersonId: '',
          recipientLinkedInUrl: '',
          message: '   ',
        }),
      }),
    ).toEqual([
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-2',
        path: 'settings.input.messageChannelId',
      }),
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-2',
        path: 'settings.input.recipientPersonId',
      }),
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-2',
        path: 'settings.input.message',
      }),
    ]);
  });

  it('skips the recipient requirement for campaign system workflows while still checking sender and message', () => {
    expect(
      getLinkedInStepIssues({
        step: buildConnectionStep({ messageChannelId: CHANNEL_ID }),
        isSystemWorkflow: true,
      }),
    ).toEqual([]);

    expect(
      getLinkedInStepIssues({
        step: buildDmStep({ messageChannelId: '', message: '   ' }),
        isSystemWorkflow: true,
      }),
    ).toEqual([
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-2',
        path: 'settings.input.messageChannelId',
      }),
      expect.objectContaining({
        code: 'MISSING_SETTING',
        stepId: 'step-2',
        path: 'settings.input.message',
      }),
    ]);
  });

  it('reports INVALID_SETTING_VALUE for static non-UUID sender and recipient IDs', () => {
    expect(
      getLinkedInStepIssues({
        step: buildConnectionStep({
          messageChannelId: 'not-a-uuid',
          rotationGroupId: 'also-not-a-uuid',
          recipientPersonId: 'bad-person-id',
        }),
      }),
    ).toEqual([
      expect.objectContaining({
        code: 'INVALID_SETTING_VALUE',
        stepId: 'step-1',
        path: 'settings.input.messageChannelId',
      }),
      expect.objectContaining({
        code: 'INVALID_SETTING_VALUE',
        stepId: 'step-1',
        path: 'settings.input.rotationGroupId',
      }),
      expect.objectContaining({
        code: 'INVALID_SETTING_VALUE',
        stepId: 'step-1',
        path: 'settings.input.recipientPersonId',
      }),
    ]);
  });
});
