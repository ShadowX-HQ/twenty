import { ToolCategory } from 'twenty-shared/ai';
import { z } from 'zod';

import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { MESSAGE_CAMPAIGN_READ_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-read-access-policy.constant';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { CustomException } from 'src/utils/custom-exception';

const getCampaignSequenceInputSchema = z.strictObject({
  campaignId: z
    .uuid()
    .describe('The UUID of the messageCampaign record to inspect.'),
});

@DefineTool({
  name: 'get_campaign_sequence',
  isReadOnly: true,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_READ_ACCESS_POLICY,
  description:
    'Read a campaign sequence in full: campaign metadata, audience list, sending schedule, ' +
    'live steps from the backing workflow canvas (not a stale record field), and launch readiness issues. ' +
    'Always call this before editing an existing campaign with save_campaign_sequence.',
})
export class GetCampaignSequenceTool extends BaseTool<
  typeof getCampaignSequenceInputSchema
> {
  readonly inputSchema = getCampaignSequenceInputSchema;

  constructor(
    private readonly lifecycleService: CampaignSequenceLifecycleService,
  ) {
    super();
  }

  async execute({
    input: { campaignId },
    context: { workspaceId, authContext },
  }: ToolExecuteArgs<
    typeof getCampaignSequenceInputSchema
  >): Promise<ToolOutput> {
    try {
      const details = await this.lifecycleService.getSequenceCampaignDetails({
        workspaceId,
        authContext,
        campaignId,
      });

      const stepCount = details.sequenceDefinition?.steps.length ?? 0;

      return {
        success: true,
        message: `Loaded campaign "${details.name || 'Untitled campaign'}" (${details.status}) with ${stepCount} step(s)`,
        result: details,
      };
    } catch (error) {
      if (error instanceof CustomException) {
        return {
          success: false,
          message: 'Failed to get campaign sequence',
          error: error.message,
        };
      }

      throw error;
    }
  }
}
