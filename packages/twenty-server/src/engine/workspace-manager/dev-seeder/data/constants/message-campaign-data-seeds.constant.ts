import {
  type CampaignSequenceDefinition,
  MessageCampaignStatus,
} from 'twenty-shared/types';
import {
  CAMPAIGN_SEQUENCE_SCHEMA_VERSION,
  DEFAULT_CAMPAIGN_SENDING_SCHEDULE,
  EMAIL_DOCUMENT_SCHEMA_VERSION,
  convertLegacyDraftToOneStepSequence,
} from 'twenty-shared/utils';

import { getCommunicationSeedIds } from 'src/engine/workspace-manager/dev-seeder/core/constants/communication-seed-ids.constant';

import { getSeededEmailGroupDomains } from 'src/engine/workspace-manager/dev-seeder/core/utils/seed-emailing-domains.util';
import { getSeededUnsubscribeTopicIds } from 'src/engine/workspace-manager/dev-seeder/core/utils/seed-unsubscribe-topics.util';
import { MESSAGE_LIST_DATA_SEED_IDS } from 'src/engine/workspace-manager/dev-seeder/data/constants/message-list-data-seeds.constant';
import { countMessageListMembers } from 'src/engine/workspace-manager/dev-seeder/data/constants/message-list-member-data-seeds.constant';

type MessageCampaignDataSeed = {
  id: string;
  position: number;
  name: string;
  subject: string;
  bodyTemplate: string;
  fromAddressPrimaryEmail: string;
  listId: string;
  unsubscribeTopicId: string;
  status: MessageCampaignStatus;
  sentAt: string | null;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  skippedCount: number;
  bouncedCount: number;
  complainedCount: number;
  enrolledCount: number;
  activeEnrollmentCount: number;
  completedEnrollmentCount: number;
  repliedCount: number;
  replyRate: number;
  uniqueOpenCount: number;
  openRate: number;
  uniqueClickCount: number;
  clickRate: number;
  sequenceDefinition: string | null;
  publishedSequenceDefinition: string | null;
  sequenceVersionNumber: number;
  sendingSchedule: string | null;
};

export const MESSAGE_CAMPAIGN_DATA_SEED_COLUMNS: (keyof MessageCampaignDataSeed)[] =
  [
    'id',
    'position',
    'name',
    'subject',
    'bodyTemplate',
    'fromAddressPrimaryEmail',
    'listId',
    'unsubscribeTopicId',
    'status',
    'sentAt',
    'sentCount',
    'deliveredCount',
    'failedCount',
    'skippedCount',
    'bouncedCount',
    'complainedCount',
    'enrolledCount',
    'activeEnrollmentCount',
    'completedEnrollmentCount',
    'repliedCount',
    'replyRate',
    'uniqueOpenCount',
    'openRate',
    'uniqueClickCount',
    'clickRate',
    'sequenceDefinition',
    'publishedSequenceDefinition',
    'sequenceVersionNumber',
    'sendingSchedule',
  ];

export const MESSAGE_CAMPAIGN_DATA_SEED_IDS = {
  PRODUCT_LAUNCH: '20202020-342c-4f7a-8c7e-37e2bc291101',
  FOUNDER_DIGEST: '20202020-342c-4f7a-8c7e-37e2bc291102',
  MULTICHANNEL_OUTREACH: '20202020-342c-4f7a-8c7e-37e2bc291103',
};

const OUTREACH_STEP_IDS = {
  CONNECT: '20202020-5e9a-4c11-8d3f-600000000001',
  ACCEPTED_CHECK: '20202020-5e9a-4c11-8d3f-600000000002',
  LINKEDIN_DM: '20202020-5e9a-4c11-8d3f-600000000003',
  EMAIL_FALLBACK: '20202020-5e9a-4c11-8d3f-600000000004',
  ACCEPTED_BRANCH: '20202020-5e9a-4c11-8d3f-600000000005',
  ELSE_BRANCH: '20202020-5e9a-4c11-8d3f-600000000006',
};

const PRODUCT_LAUNCH_STEP_ID = '20202020-5e9a-4c11-8d3f-600000000100';
export const FOUNDER_DIGEST_STEP_ID = '20202020-5e9a-4c11-8d3f-600000000101';
export const FOUNDER_DIGEST_SENT_AT = '2026-06-18T15:00:00.000Z';

const IMMEDIATE_DELAY = { mode: 'IMMEDIATE' } as const;

const FOUNDER_DIGEST_AUDIENCE_SIZE = countMessageListMembers(
  MESSAGE_LIST_DATA_SEED_IDS.FOUNDERS,
);
const FOUNDER_DIGEST_SKIPPED_COUNT = 1;
const FOUNDER_DIGEST_FAILED_COUNT = 1;
const FOUNDER_DIGEST_BOUNCED_COUNT = 1;
const FOUNDER_DIGEST_SENT_COUNT =
  FOUNDER_DIGEST_AUDIENCE_SIZE -
  FOUNDER_DIGEST_SKIPPED_COUNT -
  FOUNDER_DIGEST_FAILED_COUNT;
const FOUNDER_DIGEST_DELIVERED_COUNT =
  FOUNDER_DIGEST_SENT_COUNT - FOUNDER_DIGEST_BOUNCED_COUNT;
const FOUNDER_DIGEST_COMPLETED_ENROLLMENT_COUNT =
  FOUNDER_DIGEST_AUDIENCE_SIZE - 4;
const FOUNDER_DIGEST_REPLIED_COUNT = 2;
const FOUNDER_DIGEST_UNIQUE_OPEN_COUNT = 7;
const FOUNDER_DIGEST_UNIQUE_CLICK_COUNT = 2;

const createEmailBodyTemplate = ({
  headline,
  introduction,
  highlights,
  callToAction,
}: {
  headline: string;
  introduction: string;
  highlights: string[];
  callToAction: { label: string; href: string };
}) =>
  JSON.stringify({
    type: 'doc',
    attrs: {
      schemaVersion: EMAIL_DOCUMENT_SCHEMA_VERSION,
      canvasTheme: {
        pageBackground: '#F5F5F7',
        bodyBackground: '#FFFFFF',
        textColor: '#1D1D1F',
        width: '640px',
        padding: '48px',
        cornerRadius: '20px',
      },
    },
    content: [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: headline }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: introduction }],
      },
      {
        type: 'bulletList',
        content: highlights.map((highlight) => ({
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: highlight }],
            },
          ],
        })),
      },
      {
        type: 'button',
        attrs: {
          href: callToAction.href,
          style: { backgroundColor: '#0071E3', color: '#FFFFFF' },
        },
        content: [{ type: 'text', text: callToAction.label }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'The Apple Developer Relations team' }],
      },
    ],
  });

const buildOutreachSequence = ({
  workspaceId,
  unsubscribeTopicId,
}: {
  workspaceId: string;
  unsubscribeTopicId: string;
}): CampaignSequenceDefinition => {
  const { rotationGroups } = getCommunicationSeedIds(workspaceId);

  return {
    schemaVersion: CAMPAIGN_SEQUENCE_SCHEMA_VERSION,
    entryStepId: OUTREACH_STEP_IDS.CONNECT,
    steps: [
      {
        id: OUTREACH_STEP_IDS.CONNECT,
        type: 'SEND_LINKEDIN_CONNECTION',
        name: 'Connect on LinkedIn',
        position: null,
        delayBefore: IMMEDIATE_DELAY,
        nextStepIds: [OUTREACH_STEP_IDS.ACCEPTED_CHECK],
        settings: {
          rotationGroupId: rotationGroups.LINKEDIN_SDR,
          noteTemplate:
            'Hi {{person.name.firstName}}, I work with founders building for visionOS and would love to connect.',
          ifAlreadyConnected: 'CONTINUE',
        },
      },
      {
        id: OUTREACH_STEP_IDS.ACCEPTED_CHECK,
        type: 'CONDITION',
        name: 'Connection accepted?',
        position: null,
        delayBefore: {
          mode: 'DURATION',
          days: 3,
          hours: 0,
          minutes: 0,
          countBusinessDaysOnly: true,
        },
        nextStepIds: [],
        settings: {
          branches: [
            {
              id: OUTREACH_STEP_IDS.ACCEPTED_BRANCH,
              label: 'Accepted',
              predicate: {
                kind: 'LINKEDIN_CONNECTION_ACCEPTED',
                targetStepId: OUTREACH_STEP_IDS.CONNECT,
              },
              nextStepIds: [OUTREACH_STEP_IDS.LINKEDIN_DM],
            },
            {
              id: OUTREACH_STEP_IDS.ELSE_BRANCH,
              label: 'Not accepted',
              predicate: { kind: 'ELSE' },
              nextStepIds: [OUTREACH_STEP_IDS.EMAIL_FALLBACK],
            },
          ],
        },
      },
      {
        id: OUTREACH_STEP_IDS.LINKEDIN_DM,
        type: 'SEND_LINKEDIN_DM',
        name: 'Send intro message',
        position: null,
        delayBefore: IMMEDIATE_DELAY,
        nextStepIds: [],
        settings: {
          rotationGroupId: rotationGroups.LINKEDIN_SDR,
          bodyTemplate:
            'Thanks for connecting, {{person.name.firstName}}. Would a 20 minute walkthrough of the Vision Pro developer labs be useful?',
          ifNotConnected: 'SKIP_STEP',
        },
      },
      {
        id: OUTREACH_STEP_IDS.EMAIL_FALLBACK,
        type: 'SEND_EMAIL',
        name: 'Email follow-up',
        position: null,
        delayBefore: IMMEDIATE_DELAY,
        nextStepIds: [],
        settings: {
          senderType: 'ROTATION_GROUP',
          rotationGroupId: rotationGroups.EMAIL_OUTBOUND,
          unsubscribeTopicId,
          subject: 'Vision Pro developer labs',
          bodyTemplate: createEmailBodyTemplate({
            headline: 'Build for Apple Vision Pro with our team.',
            introduction:
              'We are hosting hands-on labs for teams starting on visionOS. Bring your app and work through it with Apple engineers.',
            highlights: [
              'One-on-one design and engineering sessions.',
              'Early access to new spatial APIs.',
            ],
            callToAction: {
              label: 'Request a lab',
              href: 'https://developer.apple.com/visionos/',
            },
          }),
          trackOpens: true,
          trackClicks: true,
        },
      },
    ],
  };
};

// Sends from the seeded email group on the verified domain so the draft is sendable on a fresh workspace
export const getMessageCampaignDataSeeds = (
  workspaceId: string,
): MessageCampaignDataSeed[] => {
  const fromAddress = `support@${getSeededEmailGroupDomains(workspaceId).verified}`;
  const unsubscribeTopicIds = getSeededUnsubscribeTopicIds(workspaceId);

  const productLaunchBody = createEmailBodyTemplate({
    headline: 'A new canvas for your ideas.',
    introduction:
      'Apple Vision Pro brings your apps into an infinite spatial canvas. Explore the tools designed to help you create remarkable experiences from day one.',
    highlights: [
      'Design immersive interfaces with visionOS and SwiftUI.',
      'Preview spatial experiences using the latest Xcode tools.',
      'Learn directly from Apple engineers in upcoming labs.',
    ],
    callToAction: {
      label: 'Start building',
      href: 'https://developer.apple.com/visionos/',
    },
  });

  const founderDigestBody = createEmailBodyTemplate({
    headline: 'Big ideas, beautifully built.',
    introduction:
      'This month, founders across the community shipped faster, reached new customers, and turned ambitious ideas into delightful products.',
    highlights: [
      'Meet three teams rethinking health, focus, and collaboration.',
      'See how App Intents can make everyday actions effortless.',
      'Save your seat for our live founder Q&A.',
    ],
    callToAction: {
      label: 'Read the stories',
      href: 'https://developer.apple.com/news/',
    },
  });

  const productLaunchSequence = convertLegacyDraftToOneStepSequence({
    fromAddress,
    subject: 'Build what comes next with Apple Vision Pro',
    bodyTemplate: productLaunchBody,
    unsubscribeTopicId:
      unsubscribeTopicIds['unsubscribe-topic-product-updates'],
    stepId: PRODUCT_LAUNCH_STEP_ID,
  });

  const founderDigestSequence = JSON.stringify(
    convertLegacyDraftToOneStepSequence({
      fromAddress,
      subject: "The tools behind this month's standout apps",
      bodyTemplate: founderDigestBody,
      unsubscribeTopicId: unsubscribeTopicIds['unsubscribe-topic-newsletter'],
      stepId: FOUNDER_DIGEST_STEP_ID,
    }),
  );

  return [
    {
      id: MESSAGE_CAMPAIGN_DATA_SEED_IDS.PRODUCT_LAUNCH,
      position: 0,
      name: 'Vision Pro developer launch',
      subject: 'Build what comes next with Apple Vision Pro',
      bodyTemplate: productLaunchBody,
      fromAddressPrimaryEmail: fromAddress,
      listId: MESSAGE_LIST_DATA_SEED_IDS.DEVELOPER_PROGRAM,
      unsubscribeTopicId:
        unsubscribeTopicIds['unsubscribe-topic-product-updates'],
      status: MessageCampaignStatus.DRAFT,
      sentAt: null,
      sentCount: 0,
      deliveredCount: 0,
      failedCount: 0,
      skippedCount: 0,
      bouncedCount: 0,
      complainedCount: 0,
      enrolledCount: 0,
      activeEnrollmentCount: 0,
      completedEnrollmentCount: 0,
      repliedCount: 0,
      replyRate: 0,
      uniqueOpenCount: 0,
      openRate: 0,
      uniqueClickCount: 0,
      clickRate: 0,
      sequenceDefinition: JSON.stringify(productLaunchSequence),
      publishedSequenceDefinition: null,
      sequenceVersionNumber: 1,
      sendingSchedule: JSON.stringify(DEFAULT_CAMPAIGN_SENDING_SCHEDULE),
    },
    {
      id: MESSAGE_CAMPAIGN_DATA_SEED_IDS.FOUNDER_DIGEST,
      position: 1,
      name: 'June founder digest',
      subject: "The tools behind this month's standout apps",
      bodyTemplate: founderDigestBody,
      fromAddressPrimaryEmail: fromAddress,
      listId: MESSAGE_LIST_DATA_SEED_IDS.FOUNDERS,
      unsubscribeTopicId: unsubscribeTopicIds['unsubscribe-topic-newsletter'],
      status: MessageCampaignStatus.COMPLETED,
      sentAt: FOUNDER_DIGEST_SENT_AT,
      sentCount: FOUNDER_DIGEST_SENT_COUNT,
      deliveredCount: FOUNDER_DIGEST_DELIVERED_COUNT,
      failedCount: FOUNDER_DIGEST_FAILED_COUNT,
      skippedCount: FOUNDER_DIGEST_SKIPPED_COUNT,
      bouncedCount: FOUNDER_DIGEST_BOUNCED_COUNT,
      complainedCount: 0,
      enrolledCount: FOUNDER_DIGEST_AUDIENCE_SIZE,
      activeEnrollmentCount: 0,
      completedEnrollmentCount: FOUNDER_DIGEST_COMPLETED_ENROLLMENT_COUNT,
      repliedCount: FOUNDER_DIGEST_REPLIED_COUNT,
      replyRate:
        FOUNDER_DIGEST_AUDIENCE_SIZE > 0
          ? Math.round(
              (FOUNDER_DIGEST_REPLIED_COUNT / FOUNDER_DIGEST_AUDIENCE_SIZE) *
                1000,
            ) / 10
          : 0,
      uniqueOpenCount: FOUNDER_DIGEST_UNIQUE_OPEN_COUNT,
      openRate:
        FOUNDER_DIGEST_SENT_COUNT > 0
          ? FOUNDER_DIGEST_UNIQUE_OPEN_COUNT / FOUNDER_DIGEST_SENT_COUNT
          : 0,
      uniqueClickCount: FOUNDER_DIGEST_UNIQUE_CLICK_COUNT,
      clickRate:
        FOUNDER_DIGEST_SENT_COUNT > 0
          ? FOUNDER_DIGEST_UNIQUE_CLICK_COUNT / FOUNDER_DIGEST_SENT_COUNT
          : 0,
      sequenceDefinition: founderDigestSequence,
      publishedSequenceDefinition: founderDigestSequence,
      sequenceVersionNumber: 1,
      sendingSchedule: JSON.stringify(DEFAULT_CAMPAIGN_SENDING_SCHEDULE),
    },
    {
      id: MESSAGE_CAMPAIGN_DATA_SEED_IDS.MULTICHANNEL_OUTREACH,
      position: 2,
      name: 'visionOS founder outreach',
      subject: 'Vision Pro developer labs',
      bodyTemplate: '',
      fromAddressPrimaryEmail: fromAddress,
      listId: MESSAGE_LIST_DATA_SEED_IDS.FOUNDERS,
      unsubscribeTopicId:
        unsubscribeTopicIds['unsubscribe-topic-product-updates'],
      status: MessageCampaignStatus.DRAFT,
      sentAt: null,
      sentCount: 0,
      deliveredCount: 0,
      failedCount: 0,
      skippedCount: 0,
      bouncedCount: 0,
      complainedCount: 0,
      enrolledCount: 0,
      activeEnrollmentCount: 0,
      completedEnrollmentCount: 0,
      repliedCount: 0,
      replyRate: 0,
      uniqueOpenCount: 0,
      openRate: 0,
      uniqueClickCount: 0,
      clickRate: 0,
      sequenceDefinition: JSON.stringify(
        buildOutreachSequence({
          workspaceId,
          unsubscribeTopicId:
            unsubscribeTopicIds['unsubscribe-topic-product-updates'],
        }),
      ),
      publishedSequenceDefinition: null,
      sequenceVersionNumber: 1,
      sendingSchedule: JSON.stringify(DEFAULT_CAMPAIGN_SENDING_SCHEDULE),
    },
  ];
};
