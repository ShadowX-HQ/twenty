import { workflowSendLinkedInConnectionActionSettingsSchema } from '../send-linkedin-connection-action-settings-schema';
import { workflowSendLinkedInDmActionSettingsSchema } from '../send-linkedin-dm-action-settings-schema';

const BASE_SETTINGS = {
  outputSchema: {},
  errorHandlingOptions: {
    retryOnFailure: { value: 0 },
    continueOnFailure: { value: false },
  },
};

describe('LinkedIn action settings schemas', () => {
  it('accepts valid connection settings including null rotationGroupId and ifAlreadyConnected', () => {
    expect(
      workflowSendLinkedInConnectionActionSettingsSchema.safeParse({
        ...BASE_SETTINGS,
        input: {
          messageChannelId: '11111111-1111-4111-8111-111111111111',
          rotationGroupId: null,
          recipientPersonId: '22222222-2222-4222-8222-222222222222',
          ifAlreadyConnected: 'SKIP_TO_NEXT',
        },
      }).success,
    ).toBe(true);
  });

  it('accepts valid DM settings including null rotationGroupId and ifNotConnected', () => {
    expect(
      workflowSendLinkedInDmActionSettingsSchema.safeParse({
        ...BASE_SETTINGS,
        input: {
          messageChannelId: '11111111-1111-4111-8111-111111111111',
          rotationGroupId: null,
          recipientLinkedInUrl: 'https://www.linkedin.com/in/ada',
          message: 'Hello',
          ifNotConnected: 'SKIP_STEP',
        },
      }).success,
    ).toBe(true);
  });

  it('rejects unknown input keys on both schemas', () => {
    expect(
      workflowSendLinkedInConnectionActionSettingsSchema.safeParse({
        ...BASE_SETTINGS,
        input: {
          messageChannelId: '11111111-1111-4111-8111-111111111111',
          recipientPersonId: '22222222-2222-4222-8222-222222222222',
          unexpectedKey: true,
        },
      }).success,
    ).toBe(false);

    expect(
      workflowSendLinkedInDmActionSettingsSchema.safeParse({
        ...BASE_SETTINGS,
        input: {
          messageChannelId: '11111111-1111-4111-8111-111111111111',
          recipientPersonId: '22222222-2222-4222-8222-222222222222',
          message: 'Hello',
          unexpectedKey: true,
        },
      }).success,
    ).toBe(false);
  });
});
