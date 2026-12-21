import { gql } from '@apollo/client';

export const ENSURE_MESSAGE_CAMPAIGN_WORKFLOW = gql`
  mutation EnsureMessageCampaignWorkflow(
    $input: MessageCampaignSequenceActionInput!
  ) {
    ensureMessageCampaignWorkflow(input: $input) {
      coreWorkflowId
      coreWorkflowVersionId
    }
  }
`;

export const SAVE_MESSAGE_CAMPAIGN_SEQUENCE = gql`
  mutation SaveMessageCampaignSequence(
    $input: SaveMessageCampaignSequenceInput!
  ) {
    saveMessageCampaignSequence(input: $input) {
      campaignId
      status
    }
  }
`;

export const LAUNCH_MESSAGE_CAMPAIGN_SEQUENCE = gql`
  mutation LaunchMessageCampaignSequence(
    $input: LaunchMessageCampaignSequenceInput!
  ) {
    launchMessageCampaignSequence(input: $input) {
      campaignId
      status
      enrolledCount
    }
  }
`;

export const PAUSE_MESSAGE_CAMPAIGN_SEQUENCE = gql`
  mutation PauseMessageCampaignSequence(
    $input: MessageCampaignSequenceActionInput!
  ) {
    pauseMessageCampaignSequence(input: $input) {
      campaignId
      status
    }
  }
`;

export const RESUME_MESSAGE_CAMPAIGN_SEQUENCE = gql`
  mutation ResumeMessageCampaignSequence(
    $input: MessageCampaignSequenceActionInput!
  ) {
    resumeMessageCampaignSequence(input: $input) {
      campaignId
      status
    }
  }
`;

export const CANCEL_MESSAGE_CAMPAIGN_SEQUENCE = gql`
  mutation CancelMessageCampaignSequence(
    $input: MessageCampaignSequenceActionInput!
  ) {
    cancelMessageCampaignSequence(input: $input) {
      campaignId
      status
    }
  }
`;

export const SET_MESSAGE_CAMPAIGN_ENROLLMENT_MODE = gql`
  mutation SetMessageCampaignEnrollmentMode(
    $input: SetMessageCampaignEnrollmentModeInput!
  ) {
    setMessageCampaignEnrollmentMode(input: $input) {
      campaignId
      enrollmentMode
    }
  }
`;

export const STOP_CAMPAIGN_ENROLLMENT = gql`
  mutation StopCampaignEnrollment($input: StopCampaignEnrollmentInput!) {
    stopCampaignEnrollment(input: $input)
  }
`;

export const GET_MESSAGE_CAMPAIGN_STEP_METRICS = gql`
  query MessageCampaignStepMetrics($campaignId: UUID!) {
    messageCampaignStepMetrics(campaignId: $campaignId) {
      stepId
      enrolledCount
      waitingDelayCount
      waitingSendSlotCount
      sentCount
      deliveredCount
      openedCount
      clickedCount
      repliedCount
      acceptedCount
      failedCount
      skippedCount
      branches {
        branchId
        count
      }
    }
  }
`;

export const GET_MESSAGE_CAMPAIGN_OVERVIEW = gql`
  query MessageCampaignOverview($campaignId: UUID!) {
    messageCampaignOverview(campaignId: $campaignId) {
      enrolledCount
      inProgressCount
      completedCount
      deliveredCount
      bouncedCount
      failedCount
      repliedCount
      heldForCreditsCount
      hasOpenTracking
      hasClickTracking
      steps {
        stepId
        name
        type
        reachedCount
        waitingCount
        sentCount
        openedCount
        clickedCount
        repliedCount
        failedCount
      }
    }
  }
`;

export const GET_MESSAGE_CAMPAIGN_ACTIVITY = gql`
  query MessageCampaignActivity(
    $campaignId: UUID!
    $types: [String!]
    $stepId: String
    $search: String
    $limit: Int
    $offset: Int
  ) {
    messageCampaignActivity(
      campaignId: $campaignId
      types: $types
      stepId: $stepId
      search: $search
      limit: $limit
      offset: $offset
    ) {
      id
      personId
      type
      occurredAt
      stepName
      detail
      workflowRunId
    }
  }
`;

export const GET_MESSAGE_CAMPAIGN_LAUNCH_CHECK = gql`
  query MessageCampaignLaunchCheck($campaignId: UUID!) {
    messageCampaignLaunchCheck(campaignId: $campaignId) {
      recipientCount
      stepCount
      issues
    }
  }
`;

export const SEND_MESSAGE_CAMPAIGN_STEP_TEST = gql`
  mutation SendMessageCampaignStepTest(
    $input: SendMessageCampaignStepTestInput!
  ) {
    sendMessageCampaignStepTest(input: $input) {
      success
    }
  }
`;
