import { CommandMenuItemContainerType } from '@/command-menu-item/types/CommandMenuItemContainerType';
import { CommandMenuItemRenderer } from '@/command-menu-item/display/components/CommandMenuItemRenderer';
import { SendLinkedInConnectionCommandButton } from '@/command-menu-item/display/components/SendLinkedInConnectionCommandButton';
import { SendLinkedInMessageCommandButton } from '@/command-menu-item/display/components/SendLinkedInMessageCommandButton';
import { CommandMenuContext } from '@/command-menu-item/contexts/CommandMenuContext';
import { PinnedCommandMenuItemsInlineMeasurements } from '@/command-menu-item/display/components/PinnedCommandMenuItemsInlineMeasurements';
import { PINNED_COMMAND_MENU_ITEMS_GAP } from '@/command-menu-item/display/constants/PinnedCommandMenuItemsGap';
import { usePinnedCommandMenuItemsInlineLayout } from '@/command-menu-item/display/hooks/usePinnedCommandMenuItemsInlineLayout';
import { getLabelledPinnedCommandMenuItemId } from '@/command-menu-item/display/utils/getLabelledPinnedCommandMenuItemId';
import { useContextStoreInstanceId } from '@/context-store/hooks/useContextStoreInstanceId';
import { NodeDimension } from '@/ui/utilities/dimensions/components/NodeDimension';
import { styled } from '@linaria/react';
import { isDefined } from 'twenty-shared/utils';
import { AnimatePresence, motion } from 'framer-motion';
import {
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import { StandardObjectNameSingular } from 'twenty-shared/types';
import { useTheme } from 'twenty-ui/theme';
import { useIsMobile } from 'twenty-ui/utilities';
import {
  type CommandMenuItemFieldsFragment,
  EngineComponentKey,
} from '~/generated-metadata/graphql';

const StyledCommandMenuItemContainer = styled(motion.div)`
  align-items: center;
  display: flex;
  justify-content: center;
`;

const StyledWrapper = styled.div`
  contain: inline-size;
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
`;

const StyledContainer = styled.div`
  display: flex;
  justify-content: flex-end;
  min-width: 0;
  width: 100%;
`;

const StyledItemsContainer = styled.div<{ shouldReverse: boolean }>`
  display: flex;
  flex-direction: ${({ shouldReverse }) =>
    shouldReverse ? 'row-reverse' : 'row'};
  gap: ${PINNED_COMMAND_MENU_ITEMS_GAP}px;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
`;

export const PinnedCommandMenuItemButtons = ({
  containerWidth,
  hiddenEngineComponentKey,
}: {
  // When set, the row shrinks to fit instead of stretching to measure free space, keeping sibling actions adjacent.
  containerWidth?: number;
  hiddenEngineComponentKey?: EngineComponentKey;
}) => {
  const theme = useTheme();
  const { commandMenuItems, commandMenuContextApi, containerType } =
    useContext(CommandMenuContext);
  const isMobile = useIsMobile();
  const [linkedInButtonsWidth, setLinkedInButtonsWidth] = useState(0);
  const contextStoreInstanceId = useContextStoreInstanceId();

  const isSinglePersonSelected =
    commandMenuContextApi.objectMetadataItem.nameSingular ===
      StandardObjectNameSingular.Person &&
    commandMenuContextApi.numberOfSelectedRecords === 1 &&
    typeof commandMenuContextApi.selectedRecords[0]?.id === 'string';

  const isSidePanelFooter =
    containerType === CommandMenuItemContainerType.SidePanelFooter;

  // Headers keep their title even on mobile, so their actions stay icon-only; only the footer has a full row for a label.
  const shouldLabelSingleCommandMenuItem = isSidePanelFooter;

  const pinnedCommandMenuItems = useMemo(
    () =>
      commandMenuItems.filter(
        (item) =>
          item.isPinned === true &&
          item.engineComponentKey !== hiddenEngineComponentKey,
      ),
    [commandMenuItems, hiddenEngineComponentKey],
  );

  const labelledCommandMenuItemId = shouldLabelSingleCommandMenuItem
    ? getLabelledPinnedCommandMenuItemId(pinnedCommandMenuItems)
    : null;

  const shouldHideCommandMenuItemLabel = (commandMenuItemId: string) =>
    (isMobile && !isSidePanelFooter) ||
    (shouldLabelSingleCommandMenuItem &&
      commandMenuItemId !== labelledCommandMenuItemId);

  const reservedLinkedInWidth = isSinglePersonSelected
    ? linkedInButtonsWidth
    : 0;
  const effectiveContainerWidth = isDefined(containerWidth)
    ? Math.max(0, containerWidth - reservedLinkedInWidth)
    : undefined;

  const {
    pinnedInlineCommandMenuItems,
    pinnedOverflowCommandMenuItems,
    onContainerDimensionChange: onRawContainerDimensionChange,
    onCommandMenuItemDimensionChange,
  } = usePinnedCommandMenuItemsInlineLayout({
    pinnedCommandMenuItems,
    layoutKey: isSidePanelFooter
      ? 'side-panel-footer'
      : `page-header-${contextStoreInstanceId}`,
    containerWidth: effectiveContainerWidth,
  });

  const handleContainerDimensionChange = useCallback(
    (dimensions: { width: number; height: number }) => {
      onRawContainerDimensionChange({
        width: Math.max(0, dimensions.width - reservedLinkedInWidth),
        height: dimensions.height,
      });
    },
    [onRawContainerDimensionChange, reservedLinkedInWidth],
  );

  const handleLinkedInDimensionChange = useCallback(
    (dimensions: { width: number; height: number }) => {
      const nextWidth =
        dimensions.width > 0
          ? dimensions.width + PINNED_COMMAND_MENU_ITEMS_GAP * 2
          : 0;

      setLinkedInButtonsWidth((prev) =>
        prev === nextWidth ? prev : nextWidth,
      );
    },
    [],
  );

  const isCommandMenuItemLabelled = (
    commandMenuItem: CommandMenuItemFieldsFragment,
  ) =>
    isDefined(commandMenuItem.shortLabel) &&
    !shouldHideCommandMenuItemLabel(commandMenuItem.id);

  // Labelled items last: rightmost in the footer, leftmost in the reversed header row.
  const displayedInlineCommandMenuItems = [
    ...pinnedInlineCommandMenuItems.filter(
      (item) => !isCommandMenuItemLabelled(item),
    ),
    ...pinnedInlineCommandMenuItems.filter(isCommandMenuItemLabelled),
  ];

  const composeEmailItem = displayedInlineCommandMenuItems.find(
    (item) => item.engineComponentKey === EngineComponentKey.COMPOSE_EMAIL,
  );
  const shouldHideLinkedInLabels = isDefined(composeEmailItem)
    ? shouldHideCommandMenuItemLabel(composeEmailItem.id)
    : isMobile && !isSidePanelFooter;

  const animatedTransition = {
    duration: theme.animation.duration.instant,
    ease: 'easeInOut' as const,
  };

  const buildLinkedInMotionNodes = (): ReactNode[] => [
    <StyledCommandMenuItemContainer
      key="send-linkedin-message"
      layout
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: 'unset', opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={animatedTransition}
    >
      <NodeDimension onDimensionChange={handleLinkedInDimensionChange}>
        <div
          style={{ display: 'flex', gap: `${PINNED_COMMAND_MENU_ITEMS_GAP}px` }}
        >
          <SendLinkedInMessageCommandButton
            shouldHideLabel={shouldHideLinkedInLabels}
          />
          <SendLinkedInConnectionCommandButton
            shouldHideLabel={shouldHideLinkedInLabels}
          />
        </div>
      </NodeDimension>
    </StyledCommandMenuItemContainer>,
  ];

  const directAnimatedChildren: ReactNode[] = [];
  let insertedLinkedIn = false;

  for (const item of displayedInlineCommandMenuItems) {
    directAnimatedChildren.push(
      <StyledCommandMenuItemContainer
        key={item.id}
        layout
        initial={{ width: 0, opacity: 0 }}
        animate={{ width: 'unset', opacity: 1 }}
        exit={{ width: 0, opacity: 0 }}
        transition={animatedTransition}
      >
        <CommandMenuItemRenderer
          item={item}
          shouldHideLabel={shouldHideCommandMenuItemLabel(item.id)}
          isPrimaryAction={
            item.engineComponentKey === EngineComponentKey.CREATE_NEW_RECORD ||
            item.engineComponentKey === EngineComponentKey.COMPOSE_CAMPAIGN
          }
        />
      </StyledCommandMenuItemContainer>,
    );

    if (
      item.engineComponentKey === EngineComponentKey.COMPOSE_EMAIL &&
      isSinglePersonSelected
    ) {
      directAnimatedChildren.push(...buildLinkedInMotionNodes());
      insertedLinkedIn = true;
    }
  }

  if (isSinglePersonSelected && !insertedLinkedIn) {
    directAnimatedChildren.push(...buildLinkedInMotionNodes());
  }

  const inlineItemsRow = (
    <StyledItemsContainer shouldReverse={!isSidePanelFooter}>
      <AnimatePresence initial={false}>
        {directAnimatedChildren}
      </AnimatePresence>
    </StyledItemsContainer>
  );

  return (
    <>
      <PinnedCommandMenuItemsInlineMeasurements
        pinnedCommandMenuItems={[
          ...pinnedInlineCommandMenuItems,
          ...pinnedOverflowCommandMenuItems,
        ]}
        shouldHideCommandMenuItemLabel={shouldHideCommandMenuItemLabel}
        onPinnedCommandMenuItemDimensionChange={
          onCommandMenuItemDimensionChange
        }
      />
      {isDefined(containerWidth) ? (
        inlineItemsRow
      ) : (
        <StyledWrapper>
          <NodeDimension onDimensionChange={handleContainerDimensionChange}>
            <StyledContainer>{inlineItemsRow}</StyledContainer>
          </NodeDimension>
        </StyledWrapper>
      )}
    </>
  );
};
