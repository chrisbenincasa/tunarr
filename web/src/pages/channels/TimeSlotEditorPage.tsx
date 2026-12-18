import { RotatingLoopIcon } from '@/components/base/LoadingIcon.tsx';
import ChannelLineupList from '@/components/channel_config/ChannelLineupList.tsx';
import { RebuildEachCycleField } from '@/components/slot_scheduler/RebuildEachCycleField.tsx';
import { ResetScheduleDialog } from '@/components/slot_scheduler/ResetScheduleDialog.tsx';
import { TimeSlotFormProvider } from '@/components/slot_scheduler/TimeSlotFormProvider.tsx';
import { TimeSlotTable } from '@/components/slot_scheduler/TimeSlotTable.tsx';
import {
  OneDayMillis,
  OneWeekMillis,
  dropdownValueToOverflow,
  flexOptions,
  initialRebuildEachCycle,
  latenessOptions,
  overflowOptions,
  overflowToDropdownValue,
  padOptions,
  slotScheduleSaveRequest,
  unavailableCustomShowSlotIndexes,
} from '@/helpers/slotSchedulerUtil.ts';
import { v4 } from 'uuid';
import type {
  TimeSlotForm,
  TimeSlotViewModel,
} from '@/model/TimeSlotModels.ts';
import { useChannelEditorLazy } from '@/store/selectors.ts';
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  ArrowBack,
  Autorenew,
  ExpandMore,
  RestartAlt,
} from '@mui/icons-material';
import type { SelectChangeEvent } from '@mui/material';
import {
  Alert,
  Box,
  Button,
  Collapse,
  Divider,
  FormControl,
  FormGroup,
  FormHelperText,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { DateTimePicker } from '@mui/x-date-pickers';
import { useQueryClient } from '@tanstack/react-query';
import { dayjsMod } from '@tunarr/shared';
import type {
  MaterializedTimeSlotSchedule,
  TimeSlotSchedule,
} from '@tunarr/types/api';
import { useToggle } from '@uidotdev/usehooks';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import {
  flatMap,
  groupBy,
  head,
  map,
  mapValues,
  range,
  sortBy,
  values,
} from 'lodash-es';
import { useCallback, useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { useSnackbar } from 'notistack';
import Breadcrumbs from '../../components/Breadcrumbs.tsx';
import PaddedPaper from '../../components/base/PaddedPaper.tsx';
import { RouterButtonLink } from '../../components/base/RouterButtonLink.tsx';
import UnsavedNavigationAlert from '../../components/settings/UnsavedNavigationAlert.tsx';
import { SlotProgrammingOptionsProvider } from '../../components/slot_scheduler/SlotProgrammingOptionsProvider.tsx';
import { getApiErrorMessage } from '../../helpers/apiError.ts';
import { useSlotProgramOptions } from '../../hooks/programming_controls/useSlotProgramOptions.ts';
import { NumericFormControllerText } from '../../components/util/TypedController.tsx';
import { invalidateTaggedQueries } from '../../helpers/queryUtil.ts';
import { toggle } from '../../helpers/util.ts';
import { useScheduleEditNotice } from '../../hooks/slot_scheduler/useScheduleEditNotice.ts';
import { useScheduleSlots } from '../../hooks/slot_scheduler/useScheduleSlots.ts';
import { useChannelSchedule } from '../../hooks/useChannelSchedule.ts';
import { useResetChannelSchedule } from '../../hooks/useResetChannelSchedule.ts';
import { useUpdateLineup } from '../../hooks/useUpdateLineup.ts';
import { resetLineup } from '../../store/channelEditor/actions.ts';
import type { Maybe } from '../../types/util.ts';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(dayjsMod);

const defaultTimeSlotSchedule: TimeSlotSchedule = {
  type: 'time',
  flexPreference: 'distribute',
  latenessMs: 0,
  maxDays: 365,
  overflow: { type: 'duration', maxMs: 0 },
  padMs: 1,
  slots: [],
  period: 'day',
  timeZoneOffset: new Date().getTimezoneOffset(),
};

function convertToViewModel(
  schedule: MaterializedTimeSlotSchedule,
): Omit<TimeSlotForm, 'rebuildEachCycle'> {
  return {
    ...schedule,
    slots: map(schedule.slots, (slot) => ({
      ...slot,
      startTime:
        slot.startTime %
        (schedule.period === 'week' ? OneWeekMillis : OneDayMillis),
    })),
  };
}

export default function TimeSlotEditorPage() {
  const { t } = useLingui();
  const {
    channelEditor: { currentEntity: channel },
    materializeOriginalProgramList,
  } = useChannelEditorLazy();
  const { data: channelSchedule } = useChannelSchedule(channel!.id);

  const [startTime, setStartTime] = useState(
    channel?.startTime ? dayjs(channel?.startTime) : dayjs(),
  );
  const [randomState, setRandomState] =
    useState<Maybe<{ seed?: number[]; discardCount?: number }>>();

  const [settingsOpen, setSettingsOpen] = useState(true);
  const [confirmResetSchedule, setConfirmResetSchedule] = useState(false);

  const canResetRebuildingSchedule =
    Boolean(channelSchedule.rebuildEachCycle) &&
    channelSchedule.schedule?.type === 'time' &&
    !(channel?.onDemand.enabled ?? false);

  const theme = useTheme();
  const smallViewport = useMediaQuery(theme.breakpoints.down('sm'));

  const [isCalculatingSlots, toggleIsCalculatingSlots] = useToggle(false);

  const formMethods = useForm<TimeSlotForm>({
    defaultValues: {
      ...(channelSchedule.schedule?.type === 'time'
        ? convertToViewModel(channelSchedule.schedule)
        : defaultTimeSlotSchedule),
      rebuildEachCycle: initialRebuildEachCycle(
        channelSchedule,
        channel?.onDemand.enabled ?? false,
      ),
    },
    // mode: 'all',
  });

  const {
    control,
    getValues,
    setValue,
    formState: { isDirty, errors },
    reset,
  } = formMethods;

  const slotArray = useFieldArray({
    control,
    name: 'slots',
    rules: {
      required: true,
    },
  });
  const { dropdownOpts: programOptions } = useSlotProgramOptions();
  const slots = useWatch({ control, name: 'slots' });
  const unavailableSlotCount = unavailableCustomShowSlotIndexes(
    slots,
    programOptions,
  ).length;

  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const notifyScheduleEdit = useScheduleEditNotice();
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

  const resetLineupToSaved = useCallback(() => {
    resetLineup();
    reset();
  }, [reset]);

  const onSave = () => {
    const { rebuildEachCycle, ...form } = getValues();
    const schedule = {
      ...form,
      timeZoneOffset: new Date().getTimezoneOffset(),
      type: 'time',
    } satisfies TimeSlotSchedule;

    updateLineupMutation.mutate(
      {
        path: {
          id: channel!.id,
        },
        body: slotScheduleSaveRequest(
          schedule,
          materializeOriginalProgramList(),
          randomState,
          rebuildEachCycle,
        ),
      },
      {
        onSuccess(data) {
          notifyScheduleEdit(data.scheduleEdit);
          reset({ ...schedule, rebuildEachCycle }, { keepDirty: false });
        },
      },
    );
  };

  const handlePeriodChange = useCallback(
    (e: SelectChangeEvent<'day' | 'week' | 'month'>) => {
      const value = e.target.value as TimeSlotSchedule['period'];
      setValue('period', value, { shouldDirty: true });
      let newSlots: TimeSlotViewModel[] = [];
      const currentSlots = getValues('slots');
      if (value === 'day') {
        // Remove slots
        // This is (sort of) what the original behavior was... keep
        // as many unique time starts as possible. Seems weird. We
        // can change in the future if we want.
        const reducedSlots = values(
          mapValues(
            groupBy(
              currentSlots.map((slot) => ({
                ...slot,
                startTime: dayjs(slot.startTime)
                  .mod(dayjs.duration(1, 'day'))
                  .asMilliseconds(),
              })),
              (slot) => slot.startTime,
            ),
            (v) => head(v)!,
          ),
        );
        newSlots = sortBy(reducedSlots, 'startTime');
      } else if (value === 'week') {
        const offsets = map(range(0, 7), (i) => i * OneDayMillis);

        // For each day offset, spread out the current slots for each day
        newSlots = flatMap(offsets, (offset) => {
          return map(currentSlots, (slot) => ({
            ...slot,
            ...('id' in slot ? { id: v4() } : {}),
            startTime: slot.startTime + offset,
          }));
        });
      }

      // Add slots
      slotArray.replace(newSlots);
    },
    [setValue, getValues, slotArray],
  );

  const { scheduleTimeSlots } = useScheduleSlots();

  const calculateSlots = () => {
    toggleIsCalculatingSlots(true);
    scheduleTimeSlots(getValues())
      .then(({ startTime, seed, discardCount }) => {
        setStartTime(dayjs(startTime));
        setRandomState({ seed, discardCount });
      })
      .catch((e) => {
        console.error(e);
      })
      .finally(() => {
        toggleIsCalculatingSlots(false);
      });
  };

  return (
    <div>
      <Breadcrumbs />
      <Stack gap={2} useFlexGap>
        <Typography variant="h4">{channel!.name}</Typography>
        {errors.slots?.message && (
          <Alert severity="error">{errors.slots.message}</Alert>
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
              <Trans>Time Slots</Trans>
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
          <TimeSlotFormProvider {...formMethods} slotArray={slotArray}>
            <SlotProgrammingOptionsProvider>
              <TimeSlotTable
                canResetSlots={canResetRebuildingSchedule}
                resetDisabledReason={
                  isDirty
                    ? t`Save or discard changes before starting a slot over`
                    : undefined
                }
                isResettingSlot={resetScheduleMutation.isPending}
                onResetSlot={(slotIndex) =>
                  resetScheduleMutation.mutate({
                    path: { id: channel!.id },
                    body: { slotIndex },
                  })
                }
              />
            </SlotProgrammingOptionsProvider>
          </TimeSlotFormProvider>
          <ResetScheduleDialog
            open={confirmResetSchedule}
            mode="channel"
            isPending={resetScheduleMutation.isPending}
            onConfirm={() =>
              resetScheduleMutation.mutate({
                path: { id: channel!.id },
                body: {},
              })
            }
            onClose={() => setConfirmResetSchedule(false)}
          />
          <Divider sx={{ my: 2 }} />
          <Stack direction="row">
            <Typography sx={{ flexGrow: 1, fontWeight: '600' }}>
              <Trans>Settings</Trans>
            </Typography>
            <ExpandMore
              sx={{ cursor: 'pointer' }}
              onClick={() => setSettingsOpen(toggle)}
            />
          </Stack>
          <Collapse in={settingsOpen}>
            <Box>
              <Grid
                container
                spacing={2}
                columns={16}
                justifyContent={'flex-start'}
              >
                <Grid size={{ sm: 16 }} sx={{ mt: 2 }}>
                  <Controller
                    control={control}
                    name="rebuildEachCycle"
                    render={({ field }) => (
                      <RebuildEachCycleField
                        value={field.value}
                        onChange={field.onChange}
                      />
                    )}
                  />
                </Grid>
                <Grid size={{ sm: 16, md: 5 }}>
                  <FormControl fullWidth margin="normal">
                    <InputLabel>
                      <Trans>Period</Trans>
                    </InputLabel>
                    <Controller
                      control={control}
                      name="period"
                      render={({ field }) => (
                        <Select
                          label={t`Period`}
                          {...field}
                          onChange={(e) => handlePeriodChange(e)}
                        >
                          <MenuItem value="day">
                            <Trans>Daily</Trans>
                          </MenuItem>
                          <MenuItem value="week">
                            <Trans>Weekly</Trans>
                          </MenuItem>
                        </Select>
                      )}
                    />
                    <FormHelperText>
                      <Trans>
                        By default, time slots are time of the day-based, you
                        can change it to time of the day + day of the week. That
                        means scheduling 7x the number of time slots. If you
                        change from daily to weekly, the current schedule will
                        be repeated 7 times. If you change from weekly to daily,
                        many of the slots will be deleted.
                      </Trans>
                    </FormHelperText>
                  </FormControl>
                </Grid>
                <Grid size={{ sm: 16, md: 5 }}>
                  <FormControl fullWidth margin="normal">
                    <InputLabel>
                      <Trans>Max Lateness</Trans>
                    </InputLabel>
                    <Controller
                      control={control}
                      name="latenessMs"
                      render={({ field }) => (
                        <Select label={t`Max Lateness`} {...field}>
                          {latenessOptions.map((opt) => (
                            <MenuItem key={opt.value} value={opt.value}>
                              {t(opt.description)}
                            </MenuItem>
                          ))}
                        </Select>
                      )}
                    />

                    <FormHelperText>
                      <Trans>
                        If a previous slot ran long, should this slot still
                        play? Controls how late a slot can start.
                      </Trans>
                    </FormHelperText>
                  </FormControl>
                </Grid>
                <Grid size={{ sm: 16, md: 5 }}>
                  <FormControl fullWidth margin="normal">
                    <InputLabel>
                      <Trans>Max Overflow</Trans>
                    </InputLabel>
                    <Controller
                      control={control}
                      name="overflow"
                      render={({ field }) => (
                        <Select
                          label={t`Max Overflow`}
                          value={overflowToDropdownValue(field.value)}
                          onChange={(e) =>
                            field.onChange(
                              dropdownValueToOverflow(e.target.value),
                            )
                          }
                        >
                          {overflowOptions.map((opt) => (
                            <MenuItem key={opt.value} value={opt.value}>
                              {t(opt.description)}
                            </MenuItem>
                          ))}
                        </Select>
                      )}
                    />

                    <FormHelperText>
                      <Trans>
                        How far past its boundary can a slot's content extend?
                        'One extra item' allows exactly one more program that
                        crosses the boundary.
                      </Trans>
                    </FormHelperText>
                  </FormControl>
                </Grid>
                <Grid size={{ sm: 16, md: 5 }}>
                  <FormControl fullWidth margin="normal">
                    <InputLabel>
                      <Trans>Pad Times</Trans>
                    </InputLabel>
                    <Controller
                      control={control}
                      name="padMs"
                      render={({ field }) => (
                        <Select label={t`Pad Times`} {...field}>
                          {padOptions.map((opt) => (
                            <MenuItem key={opt.value} value={opt.value}>
                              {t(opt.description)}
                            </MenuItem>
                          ))}
                        </Select>
                      )}
                    />

                    <FormHelperText>
                      <Trans>
                        Ensures programs have a nice-looking start time, it will
                        add Flex time to fill the gaps.
                      </Trans>
                    </FormHelperText>
                  </FormControl>
                </Grid>

                <Grid size={{ sm: 16, md: 5 }}>
                  <FormControl fullWidth margin="normal">
                    <InputLabel>
                      <Trans>Flex Style</Trans>
                    </InputLabel>
                    <Controller
                      control={control}
                      name="flexPreference"
                      render={({ field }) => (
                        <Select label={t`Flex Style`} {...field}>
                          {flexOptions.map((opt) => (
                            <MenuItem key={opt.value} value={opt.value}>
                              {t(opt.description)}
                            </MenuItem>
                          ))}
                        </Select>
                      )}
                    />
                    <FormHelperText>
                      <Trans>
                        Usually slots need to add flex time to ensure that the
                        next slot starts at the correct time. When there are
                        multiple videos in the slot, you might prefer to
                        distribute the flex time between the videos or to place
                        most of the flex time at the end of the slot.
                      </Trans>
                    </FormHelperText>
                  </FormControl>
                </Grid>
                <Grid size={{ sm: 16, md: 5 }}>
                  <FormGroup row>
                    <NumericFormControllerText
                      control={control}
                      name="maxDays"
                      prettyFieldName={t`Days to Precalculate`}
                      TextFieldProps={{
                        label: t`Days to Precalculate`,
                        fullWidth: true,
                        margin: 'normal',
                      }}
                    />

                    <FormHelperText sx={{ ml: 1 }}>
                      <Trans>
                        Maximum number of days to precalculate the schedule.
                        Note that the length of the schedule is also bounded by
                        the maximum number of programs allowed in a channel.
                        <br />
                        <strong>
                          Note: Previewing the schedule in the browser for long
                          lengths of time can cause UI performance issues
                        </strong>
                      </Trans>
                    </FormHelperText>
                  </FormGroup>
                </Grid>
              </Grid>
            </Box>
          </Collapse>
          <Divider sx={{ my: 4 }} />
          <Box sx={{ display: 'flex', justifyContent: 'center', my: 4 }}>
            <Button
              variant="contained"
              onClick={() => calculateSlots()}
              disabled={isCalculatingSlots}
              startIcon={
                isCalculatingSlots ? <RotatingLoopIcon /> : <Autorenew />
              }
            >
              <Trans>Refresh Preview</Trans>
            </Button>
          </Box>
        </PaddedPaper>
        <PaddedPaper>
          <Typography sx={{ mb: 1 }}>
            <Trans>Programming Preview</Trans>
          </Typography>
          <Divider sx={{ mb: 1 }} />
          <DateTimePicker
            label={t`Programming Start`}
            value={startTime}
            disabled
            slotProps={{ textField: { size: 'small' } }}
          />
          <ChannelLineupList
            type="selector"
            enableDnd={false}
            enableRowDelete={false}
            enableRowEdit={false}
            virtualListProps={{
              width: '100%',
              height: 600,
              itemSize: smallViewport ? 70 : 35,
              overscanCount: 5,
            }}
          />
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
          // disabled={(!isValid || !isDirty) && !programsDirty}
          disabled={unavailableSlotCount > 0}
          onClick={() => onSave()}
        >
          <Trans>Save</Trans>
        </Button>
      </Box>
    </div>
  );
}
