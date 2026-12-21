import { useQuery } from '@apollo/client/react';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { QUERY_MAX_RECORDS } from 'twenty-shared/constants';
import {
  type CampaignActivityEvent,
  type CampaignActivityType,
  MessageCampaignStatus,
  StandardObjectNameSingular,
} from 'twenty-shared/types';
import {
  canAccessThroughAllRecordsOrRlsPermission,
  capitalize,
  isDefined,
} from 'twenty-shared/utils';
import { SegmentedControl } from 'twenty-ui/components/input';
import { IconSearch } from 'twenty-ui/icon';
import { Tag, type TagColor } from 'twenty-ui/primitives/data-display';
import { Button, Input, InputGroup } from 'twenty-ui/primitives/input';
import { OverflowingTextWithTooltip } from 'twenty-ui/primitives/typography';
import { themeCssVariables, useTheme } from 'twenty-ui/theme';
import { useDebouncedCallback } from 'use-debounce';

import { GET_MESSAGE_CAMPAIGN_ACTIVITY } from '@/activities/emails/sequence/graphql/campaignSequenceOperations';
import { type MessageCampaign } from '@/activities/emails/types/MessageCampaign';
import {
  CoreObjectTableBody,
  CoreObjectTableRow,
} from '@/object-core/components/CoreObjectTableRow';
import { handleCoreObjectTableRowKeyDown } from '@/object-core/utils/handleCoreObjectTableRowKeyDown';
import { useApolloCoreClient } from '@/object-metadata/hooks/useApolloCoreClient';
import { useObjectMetadataItem } from '@/object-metadata/hooks/useObjectMetadataItem';
import { getRecordsFromRecordConnection } from '@/object-record/cache/utils/getRecordsFromRecordConnection';
import { RecordChip } from '@/object-record/components/RecordChip';
import { type RecordGqlOperationFindManyResult } from '@/object-record/graphql/types/RecordGqlOperationFindManyResult';
import { useFindManyRecords } from '@/object-record/hooks/useFindManyRecords';
import { useFindManyRecordsQuery } from '@/object-record/hooks/useFindManyRecordsQuery';
import { useObjectPermissionsForObject } from '@/object-record/hooks/useObjectPermissionsForObject';
import { type ObjectRecord } from '@/object-record/types/ObjectRecord';
import { FieldDateDisplayFormat } from '@/object-record/record-field/ui/types/FieldMetadata';
import { useOpenRecordInSidePanel } from '@/side-panel/hooks/useOpenRecordInSidePanel';
import { AnimatedPlaceholder } from '@/ui/feedback/empty-state/components/AnimatedPlaceholder/AnimatedPlaceholder';
import { EmptyState } from '@/ui/feedback/empty-state/components/EmptyState';
import { DateTimeDisplay } from '@/ui/field/display/components/DateTimeDisplay';
import { Select } from '@/ui/input/components/Select';
import { Table } from '@/ui/layout/table/components/Table';
import { TableCell } from '@/ui/layout/table/components/TableCell';
import { TableHeader } from '@/ui/layout/table/components/TableHeader';
import { TableHeaderText } from '@/ui/layout/table/components/TableHeaderText';
import { TableRow } from '@/ui/layout/table/components/TableRow';
import { TableSkeletonRows } from '@/ui/layout/table/components/TableSkeletonRows';

const GRID_TEMPLATE_COLUMNS =
  'minmax(0, 1.5fr) minmax(0, 1.2fr) minmax(0, 2.5fr) minmax(0, 1.5fr) minmax(0, 1fr)';

const PAGE_SIZE = 50;
const ALL_STEPS_VALUE = '__all__';

type ActivityFilterKey = 'all' | 'problems' | 'engagement' | 'sends';

const ACTIVITY_FILTER_TYPES: Record<
  ActivityFilterKey,
  CampaignActivityType[] | undefined
> = {
  all: undefined,
  problems: ['BOUNCED', 'FAILED', 'SKIPPED'],
  engagement: ['OPENED', 'CLICKED', 'REPLIED', 'CONNECTION_ACCEPTED'],
  sends: ['SENT', 'ENROLLED'],
};

const StyledContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[3]};
  padding: ${themeCssVariables.spacing[4]};
`;

const StyledToolbar = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: space-between;
`;

const StyledFilters = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: ${themeCssVariables.spacing[2]};
`;

const StyledSearchContainer = styled.div`
  min-width: 200px;
  width: 240px;
`;

const StyledLoadMore = styled.div`
  display: flex;
  justify-content: center;
  padding-top: ${themeCssVariables.spacing[2]};
`;

const ACTIVITY_COLORS: Record<CampaignActivityType, TagColor> = {
  ENROLLED: 'gray',
  SENT: 'gray',
  OPENED: 'blue',
  CLICKED: 'purple',
  REPLIED: 'green',
  CONNECTION_ACCEPTED: 'green',
  BOUNCED: 'red',
  COMPLETED: 'gray',
  SKIPPED: 'orange',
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

const resolveEventDisplay = (
  event: CampaignActivityEvent,
  activityLabels: Record<CampaignActivityType, string>,
  unsubscribedLabel: string,
): { color: TagColor; label: string; reason: string | null } => {
  if (event.type === 'EXITED' && event.detail === 'EXITED_UNSUBSCRIBED') {
    return { color: 'orange', label: unsubscribedLabel, reason: null };
  }

  return {
    color: ACTIVITY_COLORS[event.type],
    label: activityLabels[event.type],
    reason: isDefined(event.detail) ? formatDetail(event.detail) : null,
  };
};

type CampaignActivityTabProps = {
  campaign: MessageCampaign;
};

export const CampaignActivityTab = ({ campaign }: CampaignActivityTabProps) => {
  const { t } = useLingui();
  const theme = useTheme();
  const { openRecordInSidePanel } = useOpenRecordInSidePanel();

  const [filter, setFilter] = useState<ActivityFilterKey>('all');
  const [selectedStepId, setSelectedStepId] = useState<string>(ALL_STEPS_VALUE);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [extraEvents, setExtraEvents] = useState<CampaignActivityEvent[]>([]);
  const [extraHasMore, setExtraHasMore] = useState<boolean | null>(null);
  const [extraPeopleById, setExtraPeopleById] = useState<
    Record<string, ObjectRecord>
  >({});
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const resetPagination = () => {
    setExtraEvents([]);
    setExtraHasMore(null);
    setExtraPeopleById({});
  };

  const applySearch = useDebouncedCallback((value: string) => {
    resetPagination();
    setSearchQuery(value.trim());
  }, 250);

  useEffect(() => () => applySearch.cancel(), [applySearch]);

  const sequenceSteps =
    (campaign.publishedSequenceDefinition ?? campaign.sequenceDefinition)
      ?.steps ?? [];
  const types = ACTIVITY_FILTER_TYPES[filter];
  const stepId =
    selectedStepId === ALL_STEPS_VALUE ? undefined : selectedStepId;
  const search = searchQuery.length > 0 ? searchQuery : undefined;
  const hasActiveFilter =
    filter !== 'all' || isDefined(stepId) || isDefined(search);

  const { data, loading, error, fetchMore } = useQuery<{
    messageCampaignActivity: CampaignActivityEvent[];
  }>(GET_MESSAGE_CAMPAIGN_ACTIVITY, {
    variables: {
      campaignId: campaign.id,
      types,
      stepId,
      search,
      limit: PAGE_SIZE + 1,
      offset: 0,
    },
    pollInterval:
      campaign.status === MessageCampaignStatus.ACTIVE &&
      extraEvents.length === 0
        ? 15_000
        : 0,
    fetchPolicy: 'cache-and-network',
  });

  const firstPageRaw = data?.messageCampaignActivity ?? [];
  const firstPageEvents = firstPageRaw.slice(0, PAGE_SIZE);
  const firstPageHasMore = firstPageRaw.length > PAGE_SIZE;
  const events =
    extraEvents.length > 0
      ? [...firstPageEvents, ...extraEvents]
      : firstPageEvents;
  const hasMore = extraHasMore ?? firstPageHasMore;

  const allPersonIds = [...new Set(events.map((event) => event.personId))];
  const primaryPersonIds = allPersonIds.slice(0, QUERY_MAX_RECORDS);

  const { records: people } = useFindManyRecords({
    objectNameSingular: StandardObjectNameSingular.Person,
    filter: { id: { in: primaryPersonIds } },
    limit: primaryPersonIds.length,
    skip: primaryPersonIds.length === 0,
  });

  const apolloCoreClient = useApolloCoreClient();
  const { objectMetadataItem: personObjectMetadataItem } =
    useObjectMetadataItem({
      objectNameSingular: StandardObjectNameSingular.Person,
    });
  const personPermissions = useObjectPermissionsForObject(
    personObjectMetadataItem.id,
  );
  const canReadPerson = canAccessThroughAllRecordsOrRlsPermission({
    objectRecordsPermissions: personPermissions,
    operationType: 'read',
  });
  const { findManyRecordsQuery: findManyPeopleQuery } = useFindManyRecordsQuery(
    {
      objectNameSingular: StandardObjectNameSingular.Person,
    },
  );

  const personById = new Map<string, ObjectRecord>(
    Object.entries(extraPeopleById),
  );

  for (const person of people) {
    personById.set(person.id, person);
  }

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
  const unsubscribedLabel = t`Unsubscribed`;

  const handleLoadMore = async () => {
    setIsLoadingMore(true);

    try {
      const result = await fetchMore({
        variables: {
          campaignId: campaign.id,
          types,
          stepId,
          search,
          limit: PAGE_SIZE + 1,
          offset: events.length,
        },
      });
      const fetched = result.data?.messageCampaignActivity ?? [];
      const nextPage = fetched.slice(0, PAGE_SIZE);
      const nextEvents = [...events, ...nextPage];
      const nextOverflowPersonIds = [
        ...new Set(nextEvents.map((event) => event.personId)),
      ]
        .slice(QUERY_MAX_RECORDS)
        .filter((id) => !personById.has(id));

      if (canReadPerson && nextOverflowPersonIds.length > 0) {
        const fetchedExtraPeople: Record<string, ObjectRecord> = {};

        for (
          let index = 0;
          index < nextOverflowPersonIds.length;
          index += QUERY_MAX_RECORDS
        ) {
          const chunk = nextOverflowPersonIds.slice(
            index,
            index + QUERY_MAX_RECORDS,
          );
          const chunkResult =
            await apolloCoreClient.query<RecordGqlOperationFindManyResult>({
              query: findManyPeopleQuery,
              variables: {
                filter: { id: { in: chunk } },
                limit: chunk.length,
              },
              fetchPolicy: 'cache-first',
            });
          const connection =
            chunkResult.data?.[personObjectMetadataItem.namePlural];

          if (isDefined(connection)) {
            for (const person of getRecordsFromRecordConnection({
              recordConnection: connection,
            })) {
              fetchedExtraPeople[person.id] = person;
            }
          }
        }

        if (Object.keys(fetchedExtraPeople).length > 0) {
          setExtraPeopleById((previous) => ({
            ...previous,
            ...fetchedExtraPeople,
          }));
        }
      }

      setExtraEvents((previous) => {
        const seenIds = new Set(
          [...firstPageEvents, ...previous].map((event) => event.id),
        );

        return [
          ...previous,
          ...nextPage.filter((event) => !seenIds.has(event.id)),
        ];
      });
      setExtraHasMore(fetched.length > PAGE_SIZE);
    } finally {
      setIsLoadingMore(false);
    }
  };

  if (events.length === 0 && !loading && !hasActiveFilter) {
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
      <StyledToolbar>
        <StyledFilters>
          <SegmentedControl
            aria-label={t`Filter activity`}
            value={filter}
            onValueChange={(value: string) => {
              applySearch.flush();
              resetPagination();
              setFilter(value as ActivityFilterKey);
            }}
            options={[
              { value: 'all', label: t`All` },
              { value: 'problems', label: t`Problems` },
              { value: 'engagement', label: t`Engagement` },
              { value: 'sends', label: t`Sends` },
            ]}
          />
          {sequenceSteps.length > 1 && (
            <Select
              dropdownId={`campaign-activity-step-${campaign.id}`}
              value={selectedStepId}
              options={[
                { value: ALL_STEPS_VALUE, label: t`All steps` },
                ...sequenceSteps.map((step) => ({
                  value: step.id,
                  label: step.name,
                })),
              ]}
              onChange={(value) => {
                applySearch.flush();
                resetPagination();
                setSelectedStepId(value);
              }}
            />
          )}
        </StyledFilters>
        <StyledSearchContainer>
          <InputGroup
            size="sm"
            startElement={
              <IconSearch
                size={theme.icon.size.sm}
                color={theme.font.color.tertiary}
              />
            }
          >
            <Input
              aria-label={t`Search contact or email`}
              placeholder={t`Search contact or email`}
              value={searchInput}
              onChange={(event) => {
                const value = event.target.value;

                setSearchInput(value);
                applySearch(value);
              }}
            />
          </InputGroup>
        </StyledSearchContainer>
      </StyledToolbar>

      {events.length === 0 && !loading ? (
        <EmptyState.Root>
          <AnimatedPlaceholder type="emptyTimeline" />
          <EmptyState.Content>
            <EmptyState.Title>{t`No matching activity`}</EmptyState.Title>
            <EmptyState.Description>
              {t`Try a different filter or search term`}
            </EmptyState.Description>
          </EmptyState.Content>
        </EmptyState.Root>
      ) : (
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
                      objectNameSingular:
                        StandardObjectNameSingular.WorkflowRun,
                    })
                : undefined;
              const display = resolveEventDisplay(
                event,
                activityLabels,
                unsubscribedLabel,
              );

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
                    <Tag color={display.color}>{display.label}</Tag>
                  </TableCell>
                  <TableCell
                    overflow="hidden"
                    color={themeCssVariables.font.color.secondary}
                  >
                    {isDefined(display.reason) && (
                      <OverflowingTextWithTooltip text={display.reason} />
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
      )}

      {hasMore && (
        <StyledLoadMore>
          <Button
            size="sm"
            variant="outline"
            loading={isLoadingMore}
            onClick={() => {
              void handleLoadMore();
            }}
          >
            {t`Load more`}
          </Button>
        </StyledLoadMore>
      )}
    </StyledContainer>
  );
};
