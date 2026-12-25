import { msg } from '@lingui/core/macro';
import { isNonEmptyString } from '@sniptt/guards';
import { isValidUuid } from 'twenty-shared/utils';
import {
  WorkflowActionType,
  type WorkflowValidationIssue,
} from 'twenty-shared/workflow';

import {
  type WorkflowSendLinkedInConnectionAction,
  type WorkflowSendLinkedInDmAction,
} from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';

const isVariableOrValidUuid = (value: string): boolean =>
  value.includes('{{') || isValidUuid(value);

export const getLinkedInStepIssues = ({
  step,
  isSystemWorkflow = false,
}: {
  step: WorkflowSendLinkedInConnectionAction | WorkflowSendLinkedInDmAction;
  isSystemWorkflow?: boolean;
}): WorkflowValidationIssue[] => {
  const stepLabel = step.name ?? step.id;
  const messageChannelId = step.settings.input.messageChannelId?.trim();
  const rotationGroupId = step.settings.input.rotationGroupId?.trim();
  const recipientPersonId = step.settings.input.recipientPersonId?.trim();
  const recipientLinkedInUrl = step.settings.input.recipientLinkedInUrl?.trim();
  const issues: WorkflowValidationIssue[] = [];

  const hasMessageChannelId = isNonEmptyString(messageChannelId);
  const hasRotationGroupId = isNonEmptyString(rotationGroupId);

  if (!hasMessageChannelId && !hasRotationGroupId) {
    issues.push({
      severity: 'error',
      code: 'MISSING_SETTING',
      message: `LinkedIn step "${stepLabel}" must select a connected LinkedIn account or rotation group.`,
      userFriendlyMessage: msg`LinkedIn step "${stepLabel}" must select a connected LinkedIn account or rotation group`,
      stepId: step.id,
      path: 'settings.input.messageChannelId',
      hint: 'Set settings.input.messageChannelId or settings.input.rotationGroupId to a valid UUID or variable reference.',
    });
  } else {
    if (hasMessageChannelId && !isVariableOrValidUuid(messageChannelId)) {
      issues.push({
        severity: 'error',
        code: 'INVALID_SETTING_VALUE',
        message: `LinkedIn step "${stepLabel}" has an invalid messageChannelId.`,
        userFriendlyMessage: msg`LinkedIn step "${stepLabel}" has an invalid LinkedIn account ID`,
        stepId: step.id,
        path: 'settings.input.messageChannelId',
        hint: 'Set settings.input.messageChannelId to a valid UUID or variable reference.',
      });
    }

    if (hasRotationGroupId && !isVariableOrValidUuid(rotationGroupId)) {
      issues.push({
        severity: 'error',
        code: 'INVALID_SETTING_VALUE',
        message: `LinkedIn step "${stepLabel}" has an invalid rotationGroupId.`,
        userFriendlyMessage: msg`LinkedIn step "${stepLabel}" has an invalid rotation group ID`,
        stepId: step.id,
        path: 'settings.input.rotationGroupId',
        hint: 'Set settings.input.rotationGroupId to a valid UUID or variable reference.',
      });
    }
  }

  // Campaign system workflows supply recipients from enrollment instead of step input.
  if (!isSystemWorkflow) {
    const hasRecipientPersonId = isNonEmptyString(recipientPersonId);
    const hasRecipientLinkedInUrl = isNonEmptyString(recipientLinkedInUrl);

    if (!hasRecipientPersonId && !hasRecipientLinkedInUrl) {
      issues.push({
        severity: 'error',
        code: 'MISSING_SETTING',
        message: `LinkedIn step "${stepLabel}" must specify a recipient person ID or LinkedIn URL.`,
        userFriendlyMessage: msg`LinkedIn step "${stepLabel}" must specify a recipient person ID or LinkedIn URL`,
        stepId: step.id,
        path: 'settings.input.recipientPersonId',
        hint: 'Set settings.input.recipientPersonId or settings.input.recipientLinkedInUrl to a value or variable reference.',
      });
    } else if (
      hasRecipientPersonId &&
      !isVariableOrValidUuid(recipientPersonId)
    ) {
      issues.push({
        severity: 'error',
        code: 'INVALID_SETTING_VALUE',
        message: `LinkedIn step "${stepLabel}" has an invalid recipientPersonId.`,
        userFriendlyMessage: msg`LinkedIn step "${stepLabel}" has an invalid recipient person ID`,
        stepId: step.id,
        path: 'settings.input.recipientPersonId',
        hint: 'Set settings.input.recipientPersonId to a valid UUID or variable reference.',
      });
    }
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
