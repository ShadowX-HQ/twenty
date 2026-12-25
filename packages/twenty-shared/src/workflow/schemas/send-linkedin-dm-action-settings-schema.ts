import { z } from 'zod';

import { baseWorkflowActionSettingsSchema } from './base-workflow-action-settings-schema';

export const workflowSendLinkedInDmActionSettingsSchema =
  baseWorkflowActionSettingsSchema.extend({
    input: z.strictObject({
      messageChannelId: z.string(),
      rotationGroupId: z.string().nullable().optional(),
      recipientPersonId: z.string().optional(),
      recipientLinkedInUrl: z.string().optional(),
      message: z.string(),
      ifNotConnected: z.enum(['SKIP_STEP', 'FAIL_STEP']).optional(),
    }),
  });
