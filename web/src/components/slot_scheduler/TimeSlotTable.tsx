import { OneDayMillis } from '@/helpers/constants.ts';
import {
  customShowAvailability,
  formatTimeSlotStart,
  getTimeSlotId,
  linkedSlotCountFor,
  OneWeekMillis,
} from '@/helpers/slotSchedulerUtil.ts';
import { useSlotProgramOptionsContext } from '@/hooks/programming_controls/useSlotProgramOptions';
import { useScheduledSlotProgramDetails } from '@/hooks/slot_scheduler/useScheduledSlotProgramDetails.ts';
import type { TimeSlotViewModel } from '@/model/TimeSlotModels.ts';
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { Delete, Edit, RestartAlt, Warning } from '@mui/icons-material';
import {
  Box,
  type BoxProps,
  Dialog,
  DialogTitle,
  IconButton,
  Stack,
  styled,
  Tab,
  Tabs,
  Tooltip,
} from '@mui/material';
import { blue, green, orange, pink, purple, red } from '@mui/material/colors';
import { type SlotFiller } from '@tunarr/types/api';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import {
  capitalize,
  filter,
  identity,
  isEmpty,
  isNil,
  map,
  nth,
  sortBy,
  uniq,
} from 'lodash-es';
import type {
  MRT_ColumnDef,
  MRT_Row,
  MRT_TableInstance,
} from 'material-react-table';
import {
  MaterialReactTable,
  useMaterialReactTable,
} from 'material-react-table';
import { useCallback, useMemo, useState } from 'react';
import { match, P } from 'ts-pattern';
import { formatSlotOrder } from '../../helpers/slots.ts';
import { localeWeekdays } from '../../helpers/dayjs.ts';
import { useTimeSlotFormContext } from '../../hooks/slot_scheduler/useTimeSlotFormContext.ts';
import { useDayjs } from '../../hooks/useDayjs.ts';
import { useStoreBackedTableSettings } from '../../hooks/useTableSettings.ts';
import {
  copySlotForLinking,
  slotCanStartOver,
  slotIsLinkable,
  type SlotWarning,
  type TimeSlotTableRowType,
} from '../../model/CommonSlotModels.ts';
import { AddTimeSlotButton } from './AddTimeSlotButton.tsx';
import { ClearSlotsButton } from './ClearSlotsButton.tsx';
import { EditTimeSlotDialogContent } from './EditTimeSlotDialogContent.tsx';
import { ResetScheduleDialog } from './ResetScheduleDialog.tsx';
import { TimeSlotTableProgramCell } from './TimeSlotTableProgramCell.tsx';
import { TimeSlotWarningsDialog } from './TimeSlotWarningsDialog.tsx';

dayjs.extend(localizedFormat);

interface CircleProps extends BoxProps {
  color?: string;
}

const SmallCircle = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'color',
})<CircleProps>(({ color = '#87CEEB' }) => ({
  width: '50px',
  height: '50px',
  borderRadius: '50%',
  backgroundColor: color,
  boxShadow: `0 0 10px ${color}`,
}));

const fillerKindToColor = {
  head: blue['A100'],
  pre: purple['A100'],
  mid: red['A100'],
  post: green['200'],
  tail: orange['A100'],
  fallback: pink['A100'],
};

type CurrentEditingSlot =
  | {
      new: true;
      slot: TimeSlotViewModel;
    }
  | {
      new: false;
      slot: TimeSlotViewModel;
      index: number;
    };

type Props = {
  canResetSlots?: boolean;
  resetDisabledReason?: string;
  isResettingSlot?: boolean;
  onResetSlot?: (slotIndex: number) => void;
};

export const TimeSlotTable = ({
  canResetSlots = false,
  resetDisabledReason,
  isResettingSlot = false,
  onResetSlot,
}: Props) => {
  const { t } = useLingui();
  const providedDjs = useDayjs();
  const weekdays = useMemo(() => localeWeekdays(providedDjs()), [providedDjs]);
  const { watch, slotArray, setValue, getValues } = useTimeSlotFormContext();
  const [currentPeriod, overflow] = watch(['period', 'overflow']);
  const programOptions = useSlotProgramOptionsContext();
  const slotIds = useMemo(
    () => uniq(map(slotArray.fields, (slot) => getTimeSlotId(slot))),
    [slotArray.fields],
  );
  // Until a tab is picked, the language's first day is selected (Sunday or
  // Monday). The dayjs locale can load after the first render, so this is
  // derived on every render instead of fixed in the initial state.
  const [pickedDay, setSelectedDay] = useState<number | null>(null);
  const selectedDay = pickedDay ?? weekdays[0]?.day ?? 0;

  const tableState = useStoreBackedTableSettings(
    'TimeSlots',
    { pageIndex: 0, pageSize: 25 },
    {},
    'compact',
  );

  const detailsBySlotId = useScheduledSlotProgramDetails(slotIds);

  const [currentEditingSlot, setCurrentEditingSlot] =
    useState<CurrentEditingSlot | null>(null);

  const [currentSlotWarningsIndex, setCurrentSlotWarningsIndex] = useState<
    number | null
  >(null);

  const [resettingSlot, setResettingSlot] = useState<{
    index: number;
    linkedSlotCount: number;
  } | null>(null);

  const rows = useMemo(() => {
    return map(
      sortBy(
        slotArray.fields
          .map((slot, index) => ({
            ...slot,
            originalIndex: index,
          }))
          .filter((slot) => {
            if (currentPeriod !== 'week') {
              return true;
            }
            const start = OneDayMillis * selectedDay;
            const end = start + OneDayMillis;
            return slot.startTime >= start && slot.startTime < end;
          }),
        (slot) => slot.startTime,
      ),
      (slot, i, slots) => {
        const next = slots[(i + 1) % slots.length];
        const scale =
          i === slots.length - 1
            ? currentPeriod === 'week'
              ? OneWeekMillis
              : OneDayMillis
            : 0;
        const slotDuration = next.startTime + scale - slot.startTime;
        const warnings: SlotWarning[] = [];
        const slotId = getTimeSlotId(slot);
        const slotDetails = detailsBySlotId[slotId];
        let programCount = 0;
        if (slotDetails) {
          const effectiveOverflow = slot.overflow ?? overflow;
          const overDuration =
            effectiveOverflow.type === 'oneExtra'
              ? []
              : filter(
                  slotDetails.programDurations,
                  ({ duration }) =>
                    duration > slotDuration + effectiveOverflow.maxMs,
                );

          if (overDuration.length > 0) {
            warnings.push({
              type: 'program_too_long',
              programs: overDuration,
            });
          }

          programCount = slotDetails.programCount;
        }

        if (slot.type === 'custom-show') {
          const availability = customShowAvailability(
            programOptions,
            slot.customShowId,
          );
          if (availability !== 'available') {
            warnings.push({
              type: 'custom_show_unavailable',
              reason: availability,
            });
          }
        }

        return {
          ...slot,
          durationMs: slotDuration,
          warnings,
          programCount,
        } satisfies TimeSlotTableRowType;
      },
    );
  }, [
    currentPeriod,
    detailsBySlotId,
    overflow,
    programOptions,
    selectedDay,
    slotArray.fields,
  ]);

  const columns = useMemo<MRT_ColumnDef<TimeSlotTableRowType>[]>(() => {
    return [
      {
        header: '',
        muiTableBodyCellProps: () => ({
          sx: {
            textAlign: 'center',
          },
        }),
        id: 'status',
        Cell: ({ row }) => {
          if (!isEmpty(row.original.warnings)) {
            const len = row.original.warnings.length;
            return (
              <Tooltip
                title={plural(len, {
                  one: 'There is # warning. Click for details.',
                  other: 'There are # warnings. Click for details.',
                })}
              >
                <IconButton
                  onClick={() => setCurrentSlotWarningsIndex(row.index)}
                  size="small"
                  sx={{ fontSize: '1rem', py: 0 }}
                  disableRipple
                >
                  <Warning sx={{ fontSize: 'inherit' }} color="warning" />
                </IconButton>
              </Tooltip>
            );
          } else if (row.original.type === 'show' && row.original.missingShow) {
            return (
              <Tooltip
                title={t`This show is marked as missing in the database.`}
              >
                <Warning sx={{ fontSize: 'inherit' }} color="warning" />
              </Tooltip>
            );
          }

          return match(row.original)
            .with({ type: 'show', missingShow: P.nonNullable }, () => (
              <Tooltip
                title={t`This show is marked as missing in the database.`}
              >
                <Warning sx={{ fontSize: 'inherit' }} color="warning" />
              </Tooltip>
            ))
            .with(
              {
                type: P.union('custom-show', 'filler', 'smart-collection'),
                isMissing: true,
              },
              (slot) => (
                <Tooltip
                  title={match(slot.type)
                    .with(
                      'custom-show',
                      () =>
                        t`This playlist is marked as missing in the database.`,
                    )
                    .with(
                      'filler',
                      () =>
                        t`This filler list is marked as missing in the database.`,
                    )
                    .with(
                      'smart-collection',
                      () =>
                        t`This smart collection is marked as missing in the database.`,
                    )
                    .exhaustive()}
                >
                  <Warning sx={{ fontSize: 'inherit' }} color="warning" />
                </Tooltip>
              ),
            )
            .otherwise(() => null);
        },
        size: 40,
        enableHiding: false,
        enableColumnActions: false,
      },
      {
        header: t`Start Time`,
        accessorKey: 'startTime',
        Cell: ({ cell }) => {
          return formatTimeSlotStart(
            providedDjs().locale(),
            currentPeriod,
            cell.getValue<number>(),
          );
        },
        size: 100,
        grow: false,
      },
      {
        header: t`Program`,
        accessorFn: identity,
        id: 'programming',
        enableEditing: true,
        Cell: ({ cell }) => {
          const value = cell.getValue<TimeSlotViewModel>();
          return <TimeSlotTableProgramCell model={value} />;
        },
        grow: true,
        size: 350,
      },
      {
        header: t`Order`,
        accessorFn: formatSlotOrder,
        id: 'programOrder',
        Cell({ cell }) {
          const value = cell.getValue<string | null>();
          if (!value) {
            return '-';
          }
          return value;
        },
        enableSorting: false,
      },
      {
        header: t`Filler`,
        id: 'filler',
        accessorFn: (row) => {
          switch (row.type) {
            case 'show':
            case 'custom-show':
            case 'smart-collection':
              return row.filler ?? [];
            case 'filler':
            case 'flex':
            case 'redirect':
              return [];
          }
        },
        Cell: ({ cell }) => {
          const filler = cell.getValue<SlotFiller[]>();
          const fillerKinds = uniq(filler.flatMap((f) => f.types));
          if (fillerKinds.length === 0) {
            return '-';
          }

          return (
            <Stack direction="row" spacing={1}>
              {(
                ['head', 'pre', 'mid', 'post', 'tail', 'fallback'] as const
              ).map((type) => {
                return (
                  <Tooltip placement="top" title={capitalize(type)} key={type}>
                    <SmallCircle
                      color={fillerKindToColor[type]}
                      sx={{
                        width: '10px',
                        height: '10px',
                        visibility: fillerKinds.includes(type)
                          ? 'visible'
                          : 'hidden',
                      }}
                    />
                  </Tooltip>
                );
              })}
            </Stack>
          );
        },
      },
    ];
  }, [currentPeriod, providedDjs, t]);

  const handleDeleteSlot = (row: MRT_Row<TimeSlotTableRowType>) => {
    const index = row.original.originalIndex;
    const currentSlots = getValues('slots');
    const deletedSlot = currentSlots[index];
    const deletedGroup = slotIsLinkable(deletedSlot)
      ? deletedSlot.iterationGroup
      : undefined;

    const newSlots = currentSlots
      .filter((_, idx) => idx !== index)
      .map((slot) => {
        if (
          deletedGroup &&
          slotIsLinkable(slot) &&
          slot.iterationGroup === deletedGroup
        ) {
          const othersInGroup = currentSlots.filter(
            (s, i) =>
              i !== index &&
              s !== slot &&
              slotIsLinkable(s) &&
              s.iterationGroup === deletedGroup,
          );
          if (othersInGroup.length === 0) {
            return { ...slot, iterationGroup: undefined, linkMode: undefined };
          }
        }
        return slot;
      });

    setValue('slots', newSlots, { shouldDirty: true, shouldTouch: true });
  };

  const handleSaveSlot = useCallback(
    (slot: TimeSlotViewModel) => {
      if (!currentEditingSlot) return;

      const currentSlots = getValues('slots');
      const savedIndex = currentEditingSlot.new
        ? currentSlots.length
        : currentEditingSlot.index;
      const linkable = slotIsLinkable(slot) ? slot : undefined;
      const groupId = linkable?.iterationGroup;
      const linkedContent =
        groupId && linkable ? copySlotForLinking(linkable) : undefined;

      const newSlots = currentSlots.map((s, i) => {
        if (!currentEditingSlot.new && i === currentEditingSlot.index) {
          return slot;
        }
        if (
          linkedContent &&
          groupId &&
          i !== savedIndex &&
          slotIsLinkable(s) &&
          s.iterationGroup === groupId
        ) {
          return { ...s, ...linkedContent };
        }
        return s;
      });

      if (currentEditingSlot.new) {
        newSlots.push(slot);
      }

      setValue('slots', newSlots, { shouldDirty: true, shouldTouch: true });
    },
    [currentEditingSlot, getValues, setValue],
  );

  const renderActionCell = ({
    row,
  }: {
    row: MRT_Row<TimeSlotTableRowType>;
    table: MRT_TableInstance<TimeSlotTableRowType>;
  }) => {
    return (
      <>
        <Tooltip title={t`Edit Slot`} placement="top">
          <IconButton
            onClick={() => {
              const originalSlot =
                getValues('slots')[row.original.originalIndex];
              setCurrentEditingSlot({
                new: false,
                slot: originalSlot,
                index: row.original.originalIndex,
              });
            }}
          >
            <Edit />
          </IconButton>
        </Tooltip>
        {canResetSlots && slotCanStartOver(row.original) && (
          <Tooltip title={resetDisabledReason ?? t`Start over`} placement="top">
            <span>
              <IconButton
                aria-label={t`Start over`}
                disabled={!!resetDisabledReason || isResettingSlot}
                onClick={() => {
                  const allSlots = getValues('slots');
                  const originalSlot = allSlots[row.original.originalIndex];
                  setResettingSlot({
                    index: row.original.originalIndex,
                    linkedSlotCount: originalSlot
                      ? linkedSlotCountFor(allSlots, originalSlot)
                      : 1,
                  });
                }}
              >
                <RestartAlt />
              </IconButton>
            </span>
          </Tooltip>
        )}
        <Tooltip title={t`Delete Slot`} placement="top">
          <IconButton onClick={() => handleDeleteSlot(row)}>
            <Delete />
          </IconButton>
        </Tooltip>
      </>
    );
  };

  const table = useMaterialReactTable({
    columns,
    data: rows,
    getRowId: (row) => row.id,
    displayColumnDefOptions: {
      'mrt-row-actions': {
        grow: false,
        Header: '',
        visibleInShowHideMenu: false,
      },
    },
    enableRowActions: true,
    // TODO: Can enable this with custom options to filter by show name
    enableGlobalFilter: false,
    enableFullScreenToggle: false,
    renderRowActions: renderActionCell,
    ...tableState,
    renderTopToolbarCustomActions() {
      return (
        <Stack direction="row" alignItems="center" gap={2} useFlexGap>
          <AddTimeSlotButton
            onAdd={(slot) => setCurrentEditingSlot({ new: true, slot })}
            programOptions={programOptions}
            dayOffset={selectedDay}
          />
          <ClearSlotsButton
            fields={slotArray.fields}
            remove={slotArray.remove}
          />
        </Stack>
      );
    },
    initialState: {
      density: 'compact',
    },
    autoResetPageIndex: false,
  });

  return (
    <>
      {currentPeriod === 'week' && (
        <Box
          sx={{ width: '100%', borderBottom: 1, borderColor: 'divider', mb: 2 }}
        >
          <Tabs
            value={selectedDay}
            onChange={(_, v) => setSelectedDay(v as number)}
          >
            {weekdays.map(({ day, name }) => (
              <Tab key={day} value={day} label={<span>{name}</span>} />
            ))}
          </Tabs>
        </Box>
      )}
      <MaterialReactTable table={table} />
      <Dialog
        maxWidth="md"
        open={!!currentEditingSlot}
        fullWidth
        onClose={() => setCurrentEditingSlot(null)}
      >
        <DialogTitle>
          <Trans>Edit Slot</Trans>
        </DialogTitle>
        {currentEditingSlot && (
          <EditTimeSlotDialogContent
            slot={currentEditingSlot.slot}
            onSave={handleSaveSlot}
            onCancel={() => {}}
            onClose={() => setCurrentEditingSlot(null)}
          />
        )}
      </Dialog>
      <TimeSlotWarningsDialog
        slot={
          !isNil(currentSlotWarningsIndex)
            ? nth(rows, currentSlotWarningsIndex)
            : undefined
        }
        onClose={() => setCurrentSlotWarningsIndex(null)}
      />
      <ResetScheduleDialog
        open={!!resettingSlot}
        mode="slot"
        linkedSlotCount={resettingSlot?.linkedSlotCount}
        isPending={isResettingSlot}
        onConfirm={() => {
          if (resettingSlot) {
            onResetSlot?.(resettingSlot.index);
          }
        }}
        onClose={() => setResettingSlot(null)}
      />
    </>
  );
};
