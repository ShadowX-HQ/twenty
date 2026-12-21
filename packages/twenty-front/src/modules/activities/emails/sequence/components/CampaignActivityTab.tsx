import { useQuery } from '@apollo/client/react';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import {
  type CampaignActivityEvent,
  type CampaignActivityType,
  MessageCampaignStatus,
  StandardObjectNameSingular,
} from 'twenty-shared/types';
import { capitalize, isDefined } from 'twenty-shared/utils';
import { Tag } from 'twenty-ui/primitives/data-display';
import { OverflowingTextWithTooltip } from 'twenty-ui/primitives/typography';
import { themeCssVariables } from 'twenty-ui/theme';

import { GET_MESSAGE_CAMPAIGN_ACTIVITY } from '@/activities/emails/sequence/graphql/campaignSequenceOperations';
import { type MessageCampaign } from '@/activities/emails/types/MessageCampaign';
import {
  CoreObjectTableBody,
  CoreObjectTableRow,
} from '@/object-core/components/CoreObjectTableRow';
import { handleCoreObjectTableRowKeyDown } from '@/object-core/utils/handleCoreObjectTableRowKeyDown';
import { RecordChip } from '@/object-record/components/RecordChip';
import { useFindManyRecords } from '@/object-record/hooks/useFindManyRecords';
import { FieldDateDisplayFormat } from '@/object-record/record-field/ui/types/FieldMetadata';
import { useOpenRecordInSidePanel } from '@/side-panel/hooks/useOpenRecordInSidePanel';
import { AnimatedPlaceholder } from '@/ui/feedback/empty-state/components/AnimatedPlaceholder/AnimatedPlaceholder';
import { EmptyState } from '@/ui/feedback/empty-state/components/EmptyState';
import { DateTimeDisplay } from '@/ui/field/display/components/DateTimeDisplay';
import { Table } from '@/ui/layout/table/components/Table';
import { TableCell } from '@/ui/layout/table/components/TableCell';
import { TableHeader } from '@/ui/layout/table/components/TableHeader';
import { TableHeaderText } from '@/ui/layout/table/components/TableHeaderText';
import { TableRow } from '@/ui/layout/table/components/TableRow';
import { TableSkeletonRows } from '@/ui/layout/table/components/TableSkeletonRows';

const GRID_TEMPLATE_COLUMNS =
  'minmax(0, 1.5fr) minmax(0, 1.2fr) minmax(0, 2.5fr) minmax(0, 1.5fr) minmax(0, 1fr)';

const StyledContainer = styled.div`
  padding: ${themeCssVariables.spacing[4]};
`;

const ACTIVITY_COLORS: Record<
  CampaignActivityType,
  'gray' | 'green' | 'orange' | 'red'
> = {
  ENROLLED: 'gray',
  SENT: 'gray',
  OPENED: 'gray',
  CLICKED: 'gray',
  REPLIED: 'green',
  CONNECTION_ACCEPTED: 'green',
  BOUNCED: 'red',
  COMPLETED: 'gray',
  SKIPPED: 'gray',
  FAILED: 'red',
  CONDITION_MET: 'gray',
  CONDITION_NOT_MET: 'gray',
  WAITING: 'orange',
  FINISHED: 'green',
  EXITED: 'gray',
};

// Reasons arrive either as codes such as EXITED_REPLIED or as sentences.
const formatDetail = (detail: string) =>
  /^[A-Z_]+$/.test(detail)
    ? capitalize(
        detail.replace('EXITED_', '').replaceAll('_', ' ').toLowerCase(),
      )
    : detail;

type CampaignActivityTabProps = {
  campaign: MessageCampaign;
};

export const CampaignActivityTab = ({ campaign }: CampaignActivityTabProps) => {
  const { t } = useLingui();
  const { openRecordInSidePanel } = useOpenRecordInSidePanel();

  const { data, loading, error } = useQuery<{
    messageCampaignActivity: CampaignActivityEvent[];
  }>(GET_MESSAGE_CAMPAIGN_ACTIVITY, {
    variables: { campaignId: campaign.id },
    pollInterval: campaign.status === MessageCampaignStatus.ACTIVE ? 15_000 : 0,
    fetchPolicy: 'cache-and-network',
  });

  const events = data?.messageCampaignActivity ?? [];
  const personIds = [...new Set(events.map((event) => event.personId))];

  const { records: people } = useFindManyRecords({
    objectNameSingular: StandardObjectNameSingular.Person,
    filter: { id: { in: personIds } },
    limit: personIds.length,
    skip: personIds.length === 0,
  });
  const personById = new Map(people.map((person) => [person.id, person]));

  const activityLabels: Record<CampaignActivityType, string> = {
    ENROLLED: t`Enrolled`,
    SENT: t`Sent`,
    OPENED: t`Opened`,
    CLICKED: t`Clicked`,
    REPLIED: t`Replied`,
    CONNECTION_ACCEPTED: t`Connection accepted`,
    BOUNCED: t`Bounced`,
    COMPLETED: t`Step completed`,
    SKIPPED: t`Skipped`,
    FAILED: t`Failed`,
    CONDITION_MET: t`Condition met`,
    CONDITION_NOT_MET: t`Condition not met`,
    WAITING: t`Waiting`,
    FINISHED: t`Finished`,
    EXITED: t`Left campaign`,
  };

  if (events.length === 0 && !loading) {
    return (
      <EmptyState.Root>
        <AnimatedPlaceholder
          type={isDefined(error) ? 'errorIndex' : 'emptyTimeline'}
        />
        <EmptyState.Content>
          <EmptyState.Title>
            {isDefined(error) ? t`Could not load activity` : t`No activity yet`}
          </EmptyState.Title>
          <EmptyState.Description>
            {isDefined(error)
              ? t`Try again in a moment`
              : t`Activity appears here once the campaign is launched`}
          </EmptyState.Description>
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  return (
    <StyledContainer>
      <Table>
        <TableRow gridTemplateColumns={GRID_TEMPLATE_COLUMNS}>
          {[t`Contact`, t`Activity`, t`Reason`, t`Step`, t`When`].map(
            (title) => (
              <TableHeader key={title}>
                <TableHeaderText>{title}</TableHeaderText>
              </TableHeader>
            ),
          )}
        </TableRow>
        <CoreObjectTableBody>
          {events.length === 0 && (
            <TableSkeletonRows
              gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
              columnCount={5}
            />
          )}
          {events.map((event) => {
            const person = personById.get(event.personId);
            const { workflowRunId } = event;
            const openRun = isDefined(workflowRunId)
              ? () =>
                  openRecordInSidePanel({
                    recordId: workflowRunId,
                    objectNameSingular: StandardObjectNameSingular.WorkflowRun,
                  })
              : undefined;

            return (
              <CoreObjectTableRow
                key={event.id}
                gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
                onClick={openRun}
                onKeyDown={
                  isDefined(openRun)
                    ? handleCoreObjectTableRowKeyDown(openRun)
                    : undefined
                }
                role={isDefined(openRun) ? 'button' : undefined}
                tabIndex={isDefined(openRun) ? 0 : undefined}
              >
                <TableCell overflow="hidden">
                  {isDefined(person) && (
                    <RecordChip
                      objectNameSingular={StandardObjectNameSingular.Person}
                      record={person}
                    />
                  )}
                </TableCell>
                <TableCell overflow="hidden">
                  <Tag color={ACTIVITY_COLORS[event.type]}>
                    {activityLabels[event.type]}
                  </Tag>
                </TableCell>
                <TableCell
                  overflow="hidden"
                  color={themeCssVariables.font.color.secondary}
                >
                  {isDefined(event.detail) && (
                    <OverflowingTextWithTooltip
                      text={formatDetail(event.detail)}
                    />
                  )}
                </TableCell>
                <TableCell overflow="hidden">
                  {isDefined(event.stepName) && (
                    <OverflowingTextWithTooltip text={event.stepName} />
                  )}
                </TableCell>
                <TableCell color={themeCssVariables.font.color.secondary}>
                  <DateTimeDisplay
                    value={event.occurredAt}
                    dateFieldSettings={{
                      displayFormat: FieldDateDisplayFormat.RELATIVE,
                    }}
                  />
                </TableCell>
              </CoreObjectTableRow>
            );
          })}
        </CoreObjectTableBody>
      </Table>
    </StyledContainer>
  );
};
