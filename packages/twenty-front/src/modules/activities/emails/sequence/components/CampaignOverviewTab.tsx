import { useQuery } from '@apollo/client/react';
import { useLingui } from '@lingui/react/macro';
import {
  type CampaignOverview,
  MessageCampaignStatus,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { InlineBanner } from 'twenty-ui/components/feedback';

import { CampaignStepPerformanceTable } from '@/activities/emails/sequence/components/CampaignStepPerformanceTable';
import { GET_MESSAGE_CAMPAIGN_OVERVIEW } from '@/activities/emails/sequence/graphql/campaignSequenceOperations';
import { type MessageCampaign } from '@/activities/emails/types/MessageCampaign';
import { useNumberFormat } from '@/localization/hooks/useNumberFormat';
import { CoreObjectRunInsightsOverview } from '@/object-core/components/CoreObjectRunInsightsOverview';
import { AnimatedPlaceholder } from '@/ui/feedback/empty-state/components/AnimatedPlaceholder/AnimatedPlaceholder';
import { EmptyState } from '@/ui/feedback/empty-state/components/EmptyState';

type CampaignOverviewTabProps = {
  campaign: MessageCampaign;
};

export const CampaignOverviewTab = ({ campaign }: CampaignOverviewTabProps) => {
  const { t } = useLingui();
  const { formatNumber } = useNumberFormat();

  const { data, loading, error } = useQuery<{
    messageCampaignOverview: CampaignOverview;
  }>(GET_MESSAGE_CAMPAIGN_OVERVIEW, {
    variables: { campaignId: campaign.id },
    pollInterval: campaign.status === MessageCampaignStatus.ACTIVE ? 15_000 : 0,
    fetchPolicy: 'cache-and-network',
  });

  const overview = data?.messageCampaignOverview;

  if (!isDefined(overview) ? !loading : overview.enrolledCount === 0) {
    return (
      <EmptyState.Root>
        <AnimatedPlaceholder
          type={isDefined(error) ? 'errorIndex' : 'emptyTimeline'}
        />
        <EmptyState.Content>
          <EmptyState.Title>
            {isDefined(error) ? t`Could not load results` : t`No results yet`}
          </EmptyState.Title>
          <EmptyState.Description>
            {isDefined(error)
              ? t`Try again in a moment`
              : t`Results appear here once the campaign is launched`}
          </EmptyState.Description>
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  const emailSteps = (overview?.steps ?? []).filter(
    (step) => step.type === 'SEND_EMAIL',
  );
  const emailSentCount = emailSteps.reduce(
    (total, step) => total + step.sentCount,
    0,
  );

  const formatRate = (count: number, total: number) =>
    total === 0
      ? { value: '-' }
      : { value: formatNumber(Math.round((count / total) * 100)), suffix: '%' };

  const stats = isDefined(overview)
    ? [
        { title: t`Enrolled`, value: formatNumber(overview.enrolledCount) },
        {
          title: t`In progress`,
          value: formatNumber(overview.inProgressCount),
        },
        { title: t`Completed`, value: formatNumber(overview.completedCount) },
        { title: t`Delivered`, value: formatNumber(overview.deliveredCount) },
        { title: t`Bounced`, value: formatNumber(overview.bouncedCount) },
        { title: t`Failed`, value: formatNumber(overview.failedCount) },
        {
          title: t`Reply rate`,
          ...formatRate(overview.repliedCount, overview.enrolledCount),
        },
        ...(overview.hasOpenTracking
          ? [
              {
                title: t`Open rate`,
                ...formatRate(
                  emailSteps.reduce(
                    (total, step) => total + step.openedCount,
                    0,
                  ),
                  emailSentCount,
                ),
              },
            ]
          : []),
        ...(overview.hasClickTracking
          ? [
              {
                title: t`Click rate`,
                ...formatRate(
                  emailSteps.reduce(
                    (total, step) => total + step.clickedCount,
                    0,
                  ),
                  emailSentCount,
                ),
              },
            ]
          : []),
      ]
    : [];

  const isHeldForCredits =
    campaign.status === MessageCampaignStatus.ACTIVE &&
    (overview?.heldForCreditsCount ?? 0) > 0;

  return (
    <>
      {isHeldForCredits && (
        <InlineBanner embedded status="warning">
          {t`Sending is on hold until the workspace has more credits.`}
        </InlineBanner>
      )}
      <CoreObjectRunInsightsOverview
        hasInsights={isDefined(overview)}
        isLoading={loading}
        hasError={isDefined(error)}
        stats={stats}
        statMinimumWidth={260}
        panels={[
          {
            title: t`Step performance`,
            content: (
              <CampaignStepPerformanceTable steps={overview?.steps ?? []} />
            ),
          },
        ]}
      />
    </>
  );
};
