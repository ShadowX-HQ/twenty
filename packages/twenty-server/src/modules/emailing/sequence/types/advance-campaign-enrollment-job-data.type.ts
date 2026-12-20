export type AdvanceCampaignEnrollmentJobData = {
  workspaceId: string;
  enrollmentId: string;
  expectedStepId?: string;
  resumedFromPurpose?: 'DELAY' | 'SEND_SLOT' | 'SEND_SLOT_RETRY';
};

export type MaterializeCampaignEnrollmentsJobData = {
  workspaceId: string;
  campaignId: string;
  userWorkspaceId?: string;
  // Missing on jobs queued before list syncing existed, which were all launches.
  reason?: 'LAUNCH' | 'LIST_SYNC';
};

export type StopRemovedListMemberEnrollmentsJobData = {
  workspaceId: string;
  removedMembers: { listId: string; personId: string }[];
};

export type DetectCampaignRepliesJobData = {
  workspaceId: string;
  incomingMessages: Array<{
    messageId: string;
    messageThreadId: string | null;
    messageChannelId: string;
    channelType: 'EMAIL' | 'LINKEDIN';
    senderPersonIds: string[];
    inReplyToHeader?: string | null;
    referencesHeaders?: string[];
    subject?: string | null;
    autoSubmittedHeader?: string | null;
    precedenceHeader?: string | null;
    receivedAt: string | null;
  }>;
};
