import { ToolCategory } from 'twenty-shared/ai';
import { z } from 'zod';

import { EmailingDomainException } from 'src/engine/core-modules/emailing-domain/exceptions/emailing-domain.exception';
import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-send-access-policy.constant';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';

const manageCampaignSequenceStatusInputSchema = z.strictObject({
  campaignId: z
    .uuid()
    .describe('The UUID of the sequence campaign to transition.'),
  action: z
    .enum(['PAUSE', 'RESUME', 'CANCEL'])
    .describe(
      'PAUSE stops active enrollments until resumed; RESUME continues a PAUSED campaign; CANCEL permanently stops a SCHEDULED, ACTIVE, or PAUSED campaign.',
    ),
});

@DefineTool({
  name: 'manage_campaign_sequence_status',
  isDestructive: true,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY,
  description:
    'Pause an ACTIVE campaign sequence, resume a PAUSED campaign sequence, or cancel a SCHEDULED/ACTIVE/PAUSED campaign sequence. ' +
    'Confirm with the user before canceling an active campaign.',
})
export class ManageCampaignSequenceStatusTool extends BaseTool<
  typeof manageCampaignSequenceStatusInputSchema
> {
  readonly inputSchema = manageCampaignSequenceStatusInputSchema;

  constructor(
    private readonly lifecycleService: CampaignSequenceLifecycleService,
  ) {
    super();
  }

  async execute({
    input: { campaignId, action },
    context: { workspaceId },
  }: ToolExecuteArgs<
    typeof manageCampaignSequenceStatusInputSchema
  >): Promise<ToolOutput> {
    try {
      const result =
        action === 'PAUSE'
          ? await this.lifecycleService.pauseSequence({
              workspaceId,
              campaignId,
            })
          : action === 'RESUME'
            ? await this.lifecycleService.resumeSequence({
                workspaceId,
                campaignId,
              })
            : await this.lifecycleService.cancelSequence({
                workspaceId,
                campaignId,
              });

      return {
        success: true,
        message: `Campaign ${campaignId} transitioned to ${result.status}`,
        result,
      };
    } catch (error) {
      if (error instanceof EmailingDomainException) {
        return {
          success: false,
          message: `Failed to ${action.toLowerCase()} campaign sequence`,
          error: error.message,
        };
      }

      return {
        success: false,
        message: `Failed to ${action.toLowerCase()} campaign sequence`,
        error:
          error instanceof Error
            ? error.message
            : `Failed to ${action.toLowerCase()} campaign sequence`,
      };
    }
  }
}
