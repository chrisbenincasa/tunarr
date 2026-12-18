import { RandomSlotFormProvider } from '@/components/slot_scheduler/RandomSlotFormProvider.tsx';
import { RandomSlotSettingsForm } from '@/components/slot_scheduler/RandomSlotSettingsForm';
import { RandomSlotTable } from '@/components/slot_scheduler/RandomSlotTable.tsx';
import { ResetScheduleDialog } from '@/components/slot_scheduler/ResetScheduleDialog.tsx';
import { useSlotProgramOptions } from '@/hooks/programming_controls/useSlotProgramOptions';
import { defaultRandomSlotSchedule } from '@/model/SlotModels.ts';
import { useChannelEditor } from '@/store/selectors';
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { ArrowBack, HelpOutline, RestartAlt } from '@mui/icons-material';
import {
  Alert,
  Box,
  Button,
  Divider,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { seq } from '@tunarr/shared/util';
import type { RandomSlotSchedule } from '@tunarr/types/api';
import { useToggle } from '@uidotdev/usehooks';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import {
  groupBy,
  isUndefined,
  keys,
  mapValues,
  orderBy,
  round,
  sum,
} from 'lodash-es';
import React, { useCallback, useMemo, useState } from 'react';
import {
  FormProvider,
  useFieldArray,
  useForm,
  useWatch,
} from 'react-hook-form';
import { useSnackbar } from 'notistack';
import Breadcrumbs from '../../components/Breadcrumbs';
import PaddedPaper from '../../components/base/PaddedPaper';
import { RouterButtonLink } from '../../components/base/RouterButtonLink.tsx';
import ChannelLineupList from '../../components/channel_config/ChannelLineupList.tsx';
import UnsavedNavigationAlert from '../../components/settings/UnsavedNavigationAlert';
import { SlotProgrammingOptionsProvider } from '../../components/slot_scheduler/SlotProgrammingOptionsProvider.tsx';
import { getProgramGroupingKey } from '../../helpers/programUtil.ts';
import { invalidateTaggedQueries } from '../../helpers/queryUtil.ts';
import { getApiErrorMessage } from '../../helpers/apiError.ts';
import {
  initialRebuildEachCycle,
  slotScheduleSaveRequest,
  unavailableCustomShowSlotIndexes,
} from '../../helpers/slotSchedulerUtil';
import { useScheduleEditNotice } from '../../hooks/slot_scheduler/useScheduleEditNotice.ts';
import { useChannelSchedule } from '../../hooks/useChannelSchedule.ts';
import { useResetChannelSchedule } from '../../hooks/useResetChannelSchedule.ts';
import { useUpdateLineup } from '../../hooks/useUpdateLineup';
import type { RandomSlotForm } from '../../model/SlotModels.ts';
import { resetLineup } from '../../store/channelEditor/actions';
import type { Maybe } from '../../types/util.ts';

dayjs.extend(duration);

export default function RandomSlotEditorPage() {
  const { currentEntity: channel, programList: newLineup } = useChannelEditor();
  const { data: channelSchedule } = useChannelSchedule(channel!.id);

  const { t } = useLingui();
  const snackbar = useSnackbar();
  const notifyScheduleEdit = useScheduleEditNotice();
  const queryClient = useQueryClient();
  const updateLineupMutation = useUpdateLineup({
    onSuccess() {
      queryClient
        .invalidateQueries({
          predicate: invalidateTaggedQueries('Channels'),
        })
        .catch(console.error);
    },
    onError(error) {
      const message = getApiErrorMessage(error) ?? error.message;
      snackbar.enqueueSnackbar(t`Error saving schedule. ${message}`, {
        variant: 'error',
      });
    },
  });

  const theme = useTheme();
  const smallViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const { nameById: programOptionNameById, dropdownOpts: programOptions } =
    useSlotProgramOptions();
  const [isCalculatingSlots, toggleIsCalculatingSlots] = useToggle(false);
  const [confirmResetSchedule, setConfirmResetSchedule] = useState(false);
  const [randomState, setRandomState] =
    useState<Maybe<{ seed?: number[]; discardCount?: number }>>();

  const hasExistingTimeSlotSchedule = channelSchedule.schedule?.type === 'time';
  const canResetRebuildingSchedule =
    Boolean(channelSchedule.rebuildEachCycle) &&
    channelSchedule.schedule?.type === 'random' &&
    !(channel?.onDemand.enabled ?? false);

  const savedSlotIndexes = useMemo(() => {
    if (channelSchedule.schedule?.type !== 'random') {
      return [];
    }
    return orderBy(
      channelSchedule.schedule.slots.map((slot, originalIndex) => ({
        slot,
        originalIndex,
      })),
      ({ slot, originalIndex }) => slot.index ?? originalIndex,
      'asc',
    ).map(({ originalIndex }) => originalIndex);
  }, [channelSchedule.schedule]);

  const resetScheduleMutation = useResetChannelSchedule({
    onSuccess(data, variables) {
      if (variables.body?.slotIndex !== undefined) {
        const count = data.resetSlotIndexes?.length ?? 1;
        snackbar.enqueueSnackbar(
          plural(count, {
            one: 'Slot reset. Rebuilding after the program currently on air.',
            other:
              '# linked slots reset. Rebuilding after the program currently on air.',
          }),
          { variant: 'success' },
        );
      } else {
        snackbar.enqueueSnackbar(
          t`Schedule reset. Rebuilding after the program currently on air.`,
          { variant: 'success' },
        );
      }
    },
    onError(error) {
      const message = getApiErrorMessage(error) ?? error.message;
      snackbar.enqueueSnackbar(t`Error resetting schedule. ${message}`, {
        variant: 'error',
      });
    },
  });

  const randomSlotForm = useForm<RandomSlotForm>({
    defaultValues: {
      ...(channelSchedule.schedule?.type === 'random'
        ? {
            ...channelSchedule.schedule,
            slots: orderBy(
              channelSchedule.schedule.slots,
              (slot, idx) => slot.index ?? idx,
              'asc',
            ),
            lockWeights:
              channelSchedule.schedule.randomDistribution !== 'weighted'
                ? false
                : sum(
                    channelSchedule.schedule.slots.map((slot) => slot.weight),
                  ) > 100,
          }
        : defaultRandomSlotSchedule),
      rebuildEachCycle: initialRebuildEachCycle(
        channelSchedule,
        channel?.onDemand.enabled ?? false,
      ),
    },
  });

  const { control, getValues, formState, reset } = randomSlotForm;
  const { isDirty } = formState;

  const slotArray = useFieldArray({
    control,
    name: 'slots',
    rules: {
      required: true,
    },
  });
  const slots = useWatch({ control, name: 'slots' });
  const unavailableSlotCount = unavailableCustomShowSlotIndexes(
    slots,
    programOptions,
  ).length;

  const resetLineupToSaved = useCallback(() => {
    resetLineup();
    reset();
  }, [reset]);

  const onSave = () => {
    const { rebuildEachCycle, ...value } = getValues();
    const schedule: RandomSlotSchedule = {
      ...value,
      // Index is controlled by the field array functions
      slots: value.slots.map((slot, idx) => ({ ...slot, index: idx })),
      timeZoneOffset: new Date().getTimezoneOffset(),
      type: 'random',
    };

    updateLineupMutation.mutate(
      {
        path: {
          id: channel!.id,
        },
        body: slotScheduleSaveRequest(
          schedule,
          newLineup,
          randomState,
          rebuildEachCycle,
        ),
      },
      {
        onSuccess(data) {
          notifyScheduleEdit(data.scheduleEdit);
        },
      },
    );
  };

  const programFrequency = useMemo(() => {
    const total = newLineup.length;
    const sums = mapValues(
      groupBy(newLineup, getProgramGroupingKey),
      (group) => group.length,
    );

    return seq.collect(keys(sums), (key) => {
      const name = programOptionNameById[key];
      if (!name) {
        return;
      }

      return (
        <React.Fragment key={key}>
          <span key={key}>
            {name}: {round((sums[key] / total) * 100, 2)}%
          </span>
          <br />
        </React.Fragment>
      );
    });
  }, [newLineup, programOptionNameById]);

  const onCalculateSlotsEnd = useCallback(
    (state?: { seed?: number[]; discardCount?: number }) => {
      setRandomState(state);
      toggleIsCalculatingSlots(false);
    },
    [toggleIsCalculatingSlots],
  );

  if (isUndefined(channel)) {
    return (
      <div>
        <Trans>Loading</Trans>
      </div>
    );
  }

  return (
    <>
      <Breadcrumbs />
      <Stack gap={2} useFlexGap>
        <Typography variant="h4">
          <Trans>Slot Scheduler</Trans>
        </Typography>
        {hasExistingTimeSlotSchedule && (
          <Alert severity="warning">
            <Trans>
              This channel has an existing time slot schedule. A channel can
              only use one scheduling type at a time. Saving a schedule here
              will remove the existing time slot schedule.
            </Trans>
          </Alert>
        )}
        {unavailableSlotCount > 0 && (
          <Alert severity="error">
            {plural(unavailableSlotCount, {
              one: '# slot uses a playlist that is empty or deleted. Fix or remove it before saving.',
              other:
                '# slots use a playlist that is empty or deleted. Fix or remove them before saving.',
            })}
          </Alert>
        )}
        <PaddedPaper>
          <Stack direction="row" alignItems="center">
            <Typography sx={{ flexGrow: 1, fontWeight: 600 }}>
              <Trans>Slots</Trans>
            </Typography>
            {canResetRebuildingSchedule && (
              <Button
                variant="outlined"
                color="warning"
                size="small"
                startIcon={<RestartAlt />}
                disabled={resetScheduleMutation.isPending}
                onClick={() => setConfirmResetSchedule(true)}
              >
                <Trans>Reset schedule</Trans>
              </Button>
            )}
          </Stack>
          <Divider sx={{ my: 2 }} />
          <SlotProgrammingOptionsProvider>
            <RandomSlotFormProvider {...randomSlotForm} slotArray={slotArray}>
              <RandomSlotTable
                canResetSlots={canResetRebuildingSchedule}
                resetDisabledReason={
                  isDirty
                    ? t`Save or discard changes before starting a slot over`
                    : undefined
                }
                isResettingSlot={resetScheduleMutation.isPending}
                onResetSlot={(rowIndex) => {
                  const slotIndex = savedSlotIndexes[rowIndex];
                  if (slotIndex !== undefined) {
                    resetScheduleMutation.mutate({
                      path: { id: channel.id },
                      body: { slotIndex },
                    });
                  }
                }}
              />
            </RandomSlotFormProvider>
            <Divider sx={{ my: 2 }} />
            <FormProvider {...randomSlotForm}>
              <RandomSlotSettingsForm
                onCalculateStart={() => toggleIsCalculatingSlots(true)}
                onCalculateEnd={onCalculateSlotsEnd}
              />
            </FormProvider>
          </SlotProgrammingOptionsProvider>
          <ResetScheduleDialog
            open={confirmResetSchedule}
            mode="channel"
            isPending={resetScheduleMutation.isPending}
            onConfirm={() =>
              resetScheduleMutation.mutate({
                path: { id: channel.id },
                body: {},
              })
            }
            onClose={() => setConfirmResetSchedule(false)}
          />
        </PaddedPaper>
        <PaddedPaper>
          <Stack direction="row" sx={{ width: '100%' }}>
            <Typography sx={{ pb: 1 }}>
              <Trans>Programming Preview</Trans>
            </Typography>
            <Typography sx={{ ml: 'auto' }}>
              <Tooltip title={<>{programFrequency}</>} placement="left">
                <HelpOutline />
              </Tooltip>
            </Typography>
          </Stack>
          <Divider />
          <Box sx={{ minHeight: 400 }}>
            <ChannelLineupList
              type="selector"
              enableDnd={false}
              enableRowDelete={false}
              enableRowEdit={false}
              listEmptyMessage={
                isCalculatingSlots ? <Trans>Calculating Slots...</Trans> : null
              }
              virtualListProps={{
                width: '100%',
                height: 400,
                itemSize: smallViewport ? 70 : 35,
                overscanCount: 5,
              }}
            />
          </Box>
        </PaddedPaper>
      </Stack>
      <UnsavedNavigationAlert
        isDirty={isDirty}
        onProceed={resetLineupToSaved}
      />
      <Box sx={{ display: 'flex', justifyContent: 'end', pt: 1, columnGap: 1 }}>
        <Box flexGrow={1}>
          <RouterButtonLink
            variant="outlined"
            to=".."
            startIcon={<ArrowBack />}
            sx={{ justifyContent: 'flex-start' }}
          >
            <Trans>Back to Programming</Trans>
          </RouterButtonLink>
        </Box>
        {isDirty && (
          <Button variant="contained" onClick={() => resetLineupToSaved()}>
            <Trans>Reset Options</Trans>
          </Button>
        )}
        <Button
          variant="contained"
          disabled={unavailableSlotCount > 0}
          onClick={() => onSave()}
        >
          <Trans>Save</Trans>
        </Button>
      </Box>
    </>
  );
}
