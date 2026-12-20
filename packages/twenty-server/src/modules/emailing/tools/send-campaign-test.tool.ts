import { ToolCategory } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { MESSAGE_CAMPAIGN_WRITE_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-write-access-policy.constant';
import { SEND_CAMPAIGN_TEST_TOOL_NAME } from 'src/modules/emailing/constants/send-campaign-test-tool-name.constant';
import { CampaignStepTestSendService } from 'src/modules/emailing/sequence/services/campaign-step-test-send.service';

const sendCampaignTestInputSchema = z.strictObject({
  campaignId: z.uuid().describe('The UUID of the messageCampaign record.'),
  stepId: z
    .string()
    .min(1)
    .describe(
      'The id of a SEND_EMAIL step in the campaign sequence, from get_campaign_sequence.',
    ),
  toAddress: z
    .email()
    .describe('The single address that receives the test email.'),
});

@DefineTool({
  name: SEND_CAMPAIGN_TEST_TOOL_NAME,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_WRITE_ACCESS_POLICY,
  description:
    'Send one test of an email step of a campaign sequence to a single address, from the sender that step would use. ' +
    'Variables render with empty values or their fallbacks, since the test is not tied to a person. ' +
    'The campaign status and statistics are not changed. Limited to a few test sends per workspace per day.',
})
export class SendCampaignTestTool extends BaseTool<
  typeof sendCampaignTestInputSchema
> {
  readonly inputSchema = sendCampaignTestInputSchema;

  constructor(
    private readonly campaignStepTestSendService: CampaignStepTestSendService,
  ) {
    super();
  }

  async execute({
    input: { campaignId, stepId, toAddress },
    context: { workspaceId, userWorkspaceId },
  }: ToolExecuteArgs<typeof sendCampaignTestInputSchema>): Promise<ToolOutput> {
    if (!isDefined(userWorkspaceId)) {
      return {
        success: false,
        message: 'Failed to send campaign test',
        error: 'This tool can only run on behalf of a workspace member',
      };
    }

    const { messageId } = await this.campaignStepTestSendService.sendStepTest({
      workspaceId,
      userWorkspaceId,
      campaignId,
      stepId,
      toAddress,
    });

    return {
      success: true,
      message: `Test email sent to ${toAddress}`,
      result: { messageId },
    };
  }
}
