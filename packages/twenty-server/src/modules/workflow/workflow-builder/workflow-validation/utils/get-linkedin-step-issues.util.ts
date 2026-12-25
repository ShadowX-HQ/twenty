import { msg } from '@lingui/core/macro';
import { isNonEmptyString } from '@sniptt/guards';
import {
  WorkflowActionType,
  type WorkflowValidationIssue,
} from 'twenty-shared/workflow';

import {
  type WorkflowSendLinkedInConnectionAction,
  type WorkflowSendLinkedInDmAction,
} from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';

export const getLinkedInStepIssues = ({
  step,
}: {
  step: WorkflowSendLinkedInConnectionAction | WorkflowSendLinkedInDmAction;
}): WorkflowValidationIssue[] => {
  const stepLabel = step.name ?? step.id;
  const {
    messageChannelId,
    rotationGroupId,
    recipientPersonId,
    recipientLinkedInUrl,
  } = step.settings.input;
  const issues: WorkflowValidationIssue[] = [];

  if (
    !isNonEmptyString(messageChannelId?.trim()) &&
    !isNonEmptyString(rotationGroupId?.trim())
  ) {
    issues.push({
      severity: 'error',
      code: 'MISSING_SETTING',
      message: `LinkedIn step "${stepLabel}" must select a connected LinkedIn account or rotation group.`,
      userFriendlyMessage: msg`LinkedIn step "${stepLabel}" must select a connected LinkedIn account or rotation group`,
      stepId: step.id,
      path: 'settings.input.messageChannelId',
      hint: 'Set settings.input.messageChannelId or settings.input.rotationGroupId to a valid UUID or variable reference.',
    });
  }

  if (
    !isNonEmptyString(recipientPersonId?.trim()) &&
    !isNonEmptyString(recipientLinkedInUrl?.trim())
  ) {
    issues.push({
      severity: 'error',
      code: 'MISSING_SETTING',
      message: `LinkedIn step "${stepLabel}" must specify a recipient person ID or LinkedIn URL.`,
      userFriendlyMessage: msg`LinkedIn step "${stepLabel}" must specify a recipient person ID or LinkedIn URL`,
      stepId: step.id,
      path: 'settings.input.recipientPersonId',
      hint: 'Set settings.input.recipientPersonId or settings.input.recipientLinkedInUrl to a value or variable reference.',
    });
  }

  if (
    step.type === WorkflowActionType.SEND_LINKEDIN_DM &&
    !isNonEmptyString(step.settings.input.message?.trim())
  ) {
    issues.push({
      severity: 'error',
      code: 'MISSING_SETTING',
      message: `LinkedIn DM step "${stepLabel}" must have a message.`,
      userFriendlyMessage: msg`LinkedIn DM step "${stepLabel}" must have a message`,
      stepId: step.id,
      path: 'settings.input.message',
      hint: 'Set settings.input.message to a non-empty message or variable reference.',
    });
  }

  return issues;
};
