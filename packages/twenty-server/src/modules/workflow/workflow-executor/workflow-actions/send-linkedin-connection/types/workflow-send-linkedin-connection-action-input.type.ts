export type WorkflowSendLinkedInConnectionActionInput = {
  messageChannelId: string;
  rotationGroupId?: string | null;
  recipientPersonId?: string;
  recipientLinkedInUrl?: string;
  note?: string;
  ifAlreadyConnected?: 'CONTINUE' | 'SKIP_TO_NEXT';
};
