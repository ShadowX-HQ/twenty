export type WorkflowSendLinkedInDmActionInput = {
  messageChannelId: string;
  rotationGroupId?: string | null;
  recipientPersonId?: string;
  recipientLinkedInUrl?: string;
  message: string;
  ifNotConnected?: 'SKIP_STEP' | 'FAIL_STEP';
};
