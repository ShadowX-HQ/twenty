import { z } from 'zod';

import { baseWorkflowActionSettingsSchema } from './base-workflow-action-settings-schema';

export const workflowSendLinkedInConnectionActionSettingsSchema =
  baseWorkflowActionSettingsSchema.extend({
    input: z.strictObject({
      messageChannelId: z.string(),
      rotationGroupId: z.string().nullable().optional(),
      recipientPersonId: z.string().optional(),
      recipientLinkedInUrl: z.string().optional(),
      note: z.string().optional(),
      ifAlreadyConnected: z.enum(['CONTINUE', 'SKIP_TO_NEXT']).optional(),
    }),
  });
