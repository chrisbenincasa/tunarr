import { AddRandomSlotButton } from '@/components/slot_scheduler/AddRandomSlotButton';
import { ClearSlotsButton } from '@/components/slot_scheduler/ClearSlotsButton.tsx';
import { EditRandomSlotDialogContent } from '@/components/slot_scheduler/EditRandomSlotDialogContent';
import { RandomSlotPresetButton } from '@/components/slot_scheduler/RandomSlotPresetButton.tsx';
import { RandomSlotWarningsDialog } from '@/components/slot_scheduler/RandomSlotWarningsDialog';
import { ResetScheduleDialog } from '@/components/slot_scheduler/ResetScheduleDialog.tsx';
import {
  RandomSlotsWeightAdjustDialog,
  UnlockedWeightScale,
} from '@/components/slot_scheduler/RandomSlotsWeightAdjustDialog';
import { betterHumanize } from '@/helpers/dayjs';
import {
  customShowAvailability,
  getRandomSlotId,
  linkedSlotCountFor,
} from '@/helpers/slotSchedulerUtil.ts';
import { useSlotProgramOptionsContext } from '@/hooks/programming_controls/useSlotProgramOptions';

import { useScheduledSlotProgramDetails } from '@/hooks/slot_scheduler/useScheduledSlotProgramDetails';
import { useRandomSlotFormContext } from '@/hooks/useRandomSlotFormContext.ts';
import {
  slotIsLinkable,
  type RandomSlotTableRowType,
  type SlotWarning,
} from '@/model/CommonSlotModels';
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { Balance, RestartAlt, Warning } from '@mui/icons-material';
import Delete from '@mui/icons-material/Delete';
import Edit from '@mui/icons-material/Edit';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
} from '@mui/material';
import { seq } from '@tunarr/shared/util';
import { usePrevious, useToggle } from '@uidotdev/usehooks';
import dayjs from 'dayjs';
import {
  capitalize,
  filter,
  floor,
  identity,
  isEmpty,
  isNil,
  map,
  nth,
  round,
  sum,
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
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { P, match } from 'ts-pattern';
import { formatSlotOrder, iterationGroupColor } from '../../helpers/slots.ts';
import { useSlotName } from '../../hooks/slot_scheduler/useSlotName.ts';
import {
  useStoreBackedTableSettings,
  useTableSettings,
} from '../../hooks/useTableSettings.ts';
import type { SlotViewModel } from '../../model/SlotModels.ts';
import type { Nullable } from '../../types/util.ts';

type Props = {
  canResetSlots?: boolean;
  resetDisabledReason?: string;
  isResettingSlot?: boolean;
  onResetSlot?: (rowIndex: number) => void;
};

export const RandomSlotTable = ({
  canResetSlots = false,
  resetDisabledReason,
  isResettingSlot = false,
  onResetSlot,
}: Props) => {
  const { t } = useLingui();
  const { slotArray, getValues, watch, setValue } = useRandomSlotFormContext();
  const getSlotName = useSlotName();
  const slotDistribution = getValues('randomDistribution');
  const tableStateUpdaters = useTableSettings(
    'SlotEditor',
    { pageIndex: 0, pageSize: 25 },
    {
      weight: slotDistribution === 'weighted',
      cooldownMs: slotDistribution !== 'none',
    },
  );
  const tableSettings = useStoreBackedTableSettings(
    'SlotEditor',
    { pageIndex: 0, pageSize: 25 },
    {
      weight: slotDistribution === 'weighted',
      cooldownMs: slotDistribution !== 'none',
    },
    'compact',
  );

  const slotIds = useMemo(
    () => uniq(map(slotArray.fields, (slot) => getRandomSlotId(slot))),
    [slotArray.fields],
  );

  const [currentEditingSlot, setCurrentEditingSlot] = useState<{
    slot: SlotViewModel;
    index: number;
  } | null>(null);

  const [weightAdjustDialogOpen, toggleWeightAdjustDialogOpen] =
    useToggle(false);

  const [currentSlotWarningsIndex, setCurrentSlotWarningsIndex] = useState<
    number | null
  >(null);

  const [resettingSlot, setResettingSlot] = useState<{
    rowIndex: number;
    linkedSlotCount: number;
  } | null>(null);

  const [currentSlots, distributionType, lockWeights] = watch([
    'slots',
    'randomDistribution',
    'lockWeights',
  ]);
  const prevDistributionType = usePrevious(distributionType);
  const maxWeight = useMemo(
    () => sum(currentSlots.map((slot) => slot.weight)),
    [currentSlots],
  );

  const setSlotsAndDirty = useCallback(
    (newSlots: SlotViewModel[]) => {
      setValue('slots', newSlots, {
        shouldDirty: true,
        shouldTouch: true,
      });
    },
    [setValue],
  );

  useEffect(() => {
    const sub = watch((value, { name }) => {
      if (name === 'randomDistribution') {
        match([prevDistributionType, value.randomDistribution])
          .with([P._, P.nullish], () => {})
          // Uniform, all slots get same weight.
          // No distribution, slots are scheduled in order, weight doesn't matter
          .with([P._, P.union('none', 'uniform')], () =>
            setSlotsAndDirty(
              currentSlots.map((slot) => ({ ...slot, weight: 100 })),
            ),
          )
          // Changing to weighted
          .with([P.not('weighted'), 'weighted'], () => {
            // Here we have to calculate the weights
            if (value.lockWeights) {
              // If weights are relative, we distribute to start
              const newWeight = round(100 / currentSlots.length, 2);
              setSlotsAndDirty(
                currentSlots.map((slot) => ({ ...slot, weight: newWeight })),
              );
            } else {
              // If weights are independent scale them relative to
              setSlotsAndDirty(
                currentSlots.map((slot) => ({
                  ...slot,
                  weight: UnlockedWeightScale * 100,
                })),
              );
            }
          })
          .otherwise(() => {});
      }

      if (name === 'lockWeights' && value.randomDistribution === 'weighted') {
        if (value.lockWeights) {
          // If we're moving to locked weights
          const summedWeights = sum(currentSlots.map((slot) => slot.weight));
          const scaled = currentSlots.map((slot) => ({
            ...slot,
            weight: round((slot.weight / summedWeights) * 100.0, 2),
          }));
          setSlotsAndDirty(scaled);
        }
      }

      tableStateUpdaters.colVisibilityState.setter((prev) => ({
        ...prev,
        weight: value.randomDistribution === 'weighted',
        cooldownMs: value.randomDistribution !== 'none',
      }));
    });
    return () => sub.unsubscribe();
  }, [currentSlots, prevDistributionType, setSlotsAndDirty, setValue, watch]);

  const columns = useMemo<MRT_ColumnDef<RandomSlotTableRowType>[]>(() => {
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
          }
          return match(row.original)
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
        header: t`Type`,
        accessorKey: 'durationSpec.type',
        Cell: ({ cell }) => {
          const value = cell.getValue<string>();
          return capitalize(value);
        },
        size: 100,
        grow: false,
      },
      {
        header: t`Duration`,
        id: 'duration',
        accessorFn: (slot) => {
          switch (slot.durationSpec.type) {
            case 'fixed':
              return slot.durationSpec.durationMs;
            case 'dynamic':
              return slot.durationSpec.programCount;
          }
        },
        Cell: ({ cell, row }) => {
          const value = cell.getValue<number>();
          switch (row.original.durationSpec.type) {
            case 'fixed':
              return betterHumanize(dayjs.duration(value), {
                exact: true,
                style: 'full',
              });
            case 'dynamic':
              return plural(value, { one: '# program', other: '# programs' });
          }
        },
        size: 100,
        grow: false,
      },
      {
        header: t`Program`,
        id: 'programming',
        accessorFn: identity,
        enableEditing: true,
        Cell: ({ cell }) => {
          const value = cell.getValue<SlotViewModel>();
          const group =
            'iterationGroup' in value ? value.iterationGroup : undefined;
          const mode =
            'linkMode' in value
              ? (value as { linkMode?: string }).linkMode
              : undefined;
          const groupSlotCount = group
            ? currentSlots.filter(
                (s) => 'iterationGroup' in s && s.iterationGroup === group,
              ).length
            : 0;
          return (
            <Stack direction="row" alignItems="center" gap={0.5}>
              {getSlotName(value)}
              {group && (
                <Chip
                  label={`${capitalize(mode ?? 'continue')} (${groupSlotCount})`}
                  size="small"
                  sx={{
                    backgroundColor: iterationGroupColor(group),
                    color: '#fff',
                    fontSize: '0.7rem',
                    height: 20,
                  }}
                />
              )}
            </Stack>
          );
        },
        grow: true,
        size: 350,
      },
      {
        header: t`Order`,
        accessorFn: formatSlotOrder,
        id: 'programOrder',
        Header() {
          return (
            <Tooltip
              placement="top"
              title={t`Order of programming within the slot`}
            >
              <span>
                <Trans>Order</Trans>
              </span>
            </Tooltip>
          );
        },
        Cell({ cell }) {
          const value = cell.getValue<Nullable<string>>();
          if (!value) {
            return '-';
          }
          return value;
        },
        enableSorting: false,
      },
      {
        header: t`Cooldown`,
        accessorKey: 'cooldownMs',
        Cell: ({ cell }) => {
          const value = cell.getValue<number>();
          if (value <= 0) {
            return '0s';
          }

          return betterHumanize(dayjs.duration(value), {
            exact: true,
            style: 'full',
          });
        },
        size: 100,
        grow: false,
      },
      {
        header: t`Weight`,
        accessorKey: 'weight',
        enableSorting: false,
        Cell: ({ cell }) => {
          const value = cell.getValue<number>();
          if (lockWeights) {
            return `${value}%`;
          } else {
            return `${round((value / maxWeight) * 100.0, 2)}%`;
          }
        },
      },
    ];
  }, [currentSlots, getSlotName, lockWeights, maxWeight, t]);

  const onDeleteSlot = useCallback(
    (index: number) => {
      const deletedSlot = currentSlots[index];
      const deletedGroup =
        'iterationGroup' in deletedSlot
          ? deletedSlot.iterationGroup
          : undefined;

      const removedSlotWeight = currentSlots[index].weight;
      const newLength = currentSlots.length - 1;
      const distributed = removedSlotWeight / newLength;

      const newSlots = seq.collect(currentSlots, (slot, idx) => {
        if (idx === index) return;

        const updated = {
          ...slot,
          weight: floor(slot.weight + distributed, 2),
        };

        if (
          deletedGroup &&
          'iterationGroup' in slot &&
          slot.iterationGroup === deletedGroup
        ) {
          const othersInGroup = currentSlots.filter(
            (s, i) =>
              i !== index &&
              i !== idx &&
              'iterationGroup' in s &&
              s.iterationGroup === deletedGroup,
          );
          if (othersInGroup.length === 0) {
            return {
              ...updated,
              iterationGroup: undefined,
              linkMode: undefined,
            };
          }
        }

        return updated;
      });

      setValue('slots', newSlots, {
        shouldDirty: true,
        shouldTouch: true,
      });
    },
    [currentSlots, setValue],
  );

  const renderActionCell = ({
    row,
  }: {
    row: MRT_Row<RandomSlotTableRowType>;
    table: MRT_TableInstance<RandomSlotTableRowType>;
  }) => {
    return (
      <>
        <Tooltip title={t`Edit Slot`} placement="top">
          <IconButton
            onClick={() => {
              const originalSlot = getValues('slots')[row.index];
              setCurrentEditingSlot({
                slot: originalSlot,
                index: row.index,
              });
            }}
          >
            <Edit />
          </IconButton>
        </Tooltip>
        {canResetSlots && slotIsLinkable(row.original) && (
          <Tooltip title={resetDisabledReason ?? t`Start over`} placement="top">
            <span>
              <IconButton
                aria-label={t`Start over`}
                disabled={!!resetDisabledReason || isResettingSlot}
                onClick={() => {
                  const allSlots = getValues('slots');
                  const originalSlot = allSlots[row.index];
                  setResettingSlot({
                    rowIndex: row.index,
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
          <IconButton onClick={() => onDeleteSlot(row.index)}>
            <Delete />
          </IconButton>
        </Tooltip>
      </>
    );
  };

  const detailsBySlotId = useScheduledSlotProgramDetails(slotIds);
  const slotProgramOptions = useSlotProgramOptionsContext();

  const rows = useMemo<RandomSlotTableRowType[]>(() => {
    return map(currentSlots, (slot, idx) => {
      const warnings: SlotWarning[] = [];
      const slotId = getRandomSlotId(slot);
      const slotDetails = detailsBySlotId[slotId];
      let programCount = 0;
      if (slotDetails) {
        const durationSpec = slot.durationSpec;
        if (durationSpec.type === 'fixed') {
          const overDuration = filter(
            slotDetails.programDurations,
            ({ duration }) => duration > durationSpec.durationMs,
          );

          if (overDuration.length > 0) {
            warnings.push({
              type: 'program_too_long',
              programs: overDuration,
            });
          }
        }

        programCount = slotDetails.programCount;
      }

      if (slot.type === 'custom-show') {
        const availability = customShowAvailability(
          slotProgramOptions,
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
        id: slotArray.fields[idx].id,
        programCount,
        warnings,
      } satisfies RandomSlotTableRowType;
    });
  }, [currentSlots, detailsBySlotId, slotArray.fields, slotProgramOptions]);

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
    positionActionsColumn: 'last',
    enableRowActions: true,
    // TODO: Can enable this with custom options to filter by show name
    enableGlobalFilter: false,
    enableFullScreenToggle: false,
    renderRowActions: renderActionCell,
    renderTopToolbarCustomActions() {
      return (
        <Stack direction="row" alignItems="center" gap={2} useFlexGap>
          <AddRandomSlotButton
            onAdd={(slot) =>
              setCurrentEditingSlot({ slot, index: slotArray.fields.length })
            }
          />
          {distributionType === 'weighted' && slotArray.fields.length > 1 && (
            <Button
              onClick={() => toggleWeightAdjustDialogOpen(true)}
              startIcon={<Balance />}
            >
              <Trans>Adjust Weights</Trans>
            </Button>
          )}
          <RandomSlotPresetButton />
          <ClearSlotsButton
            fields={slotArray.fields}
            remove={slotArray.remove}
          />
        </Stack>
      );
    },

    autoResetPageIndex: false,
    enableSorting: distributionType !== 'none',
    enableRowOrdering: distributionType === 'none',
    muiRowDragHandleProps: ({ table }) => ({
      onDragEnd: () => {
        const { draggingRow, hoveredRow } = table.getState();
        if (hoveredRow && draggingRow) {
          slotArray.swap(hoveredRow.index!, draggingRow.index);
        }
      },
    }),
    ...tableSettings,
    initialState: {
      ...tableSettings.initialState,
      density: 'compact',
    },
  });

  const stopBubble: React.DragEventHandler = useCallback((e) => {
    e.stopPropagation();
  }, []);

  return (
    <>
      {/* This is necessary to ensure that the any react-dnd driven stuff still works, since they listen to events on the top-level window */}
      <Box
        onDragStart={stopBubble}
        onDragEnter={stopBubble}
        onDragOver={stopBubble}
        onDrop={stopBubble}
      >
        <MaterialReactTable table={table} />
      </Box>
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
          <EditRandomSlotDialogContent
            slot={currentEditingSlot.slot}
            index={currentEditingSlot.index}
            onCancel={() => setCurrentEditingSlot(null)}
            onSave={() => setCurrentEditingSlot(null)}
          />
        )}
      </Dialog>
      <RandomSlotWarningsDialog
        slot={
          !isNil(currentSlotWarningsIndex)
            ? nth(rows, currentSlotWarningsIndex)
            : undefined
        }
        onClose={() => setCurrentSlotWarningsIndex(null)}
      />
      <RandomSlotsWeightAdjustDialog
        open={weightAdjustDialogOpen}
        onClose={() => toggleWeightAdjustDialogOpen()}
      />
      <ResetScheduleDialog
        open={!!resettingSlot}
        mode="slot"
        linkedSlotCount={resettingSlot?.linkedSlotCount}
        isPending={isResettingSlot}
        onConfirm={() => {
          if (resettingSlot) {
            onResetSlot?.(resettingSlot.rowIndex);
          }
        }}
        onClose={() => setResettingSlot(null)}
      />
    </>
  );
};
