import ChannelLineupList from '@/components/channel_config/ChannelLineupList.tsx';
import {
  type FillerListFormValues,
  toFillerListFormValues,
  useFillerListForm,
} from '@/components/fillers/fillerListForm.ts';
import { FillerListFormView } from '@/components/fillers/FillerListFormView.tsx';
import { StreamSelectionProfileSelect } from '@/components/profiles/StreamSelectionProfileSelect.tsx';
import { postApiFillerLists } from '@/generated/sdk.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useSuspendedStore } from '@/hooks/useSuspendedStore.ts';
import { removeFillerListProgram } from '@/store/entityEditor/util.ts';
import {
  clearCurrentFillerList,
  resetFillerList,
  updateCurrentFillerList,
} from '@/store/fillerListEditor/action.ts';
import useStore from '@/store/index.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useSnackbar } from 'notistack';
import { useCallback, useState } from 'react';

export function NewFillerPage() {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const fillerList = useSuspendedStore((s) => s.fillerListEditor.currentEntity);
  const {
    programList,
    dirty: { programs: programsDirty },
  } = useStore((s) => s.fillerListEditor);
  const [defaultValues] = useState<FillerListFormValues>(() =>
    toFillerListFormValues(fillerList),
  );

  const createFillerMutation = useMutation({
    mutationKey: ['fillers', 'new'],
    mutationFn: (values: FillerListFormValues) =>
      postApiFillerLists({
        body: {
          name: values.name,
          programs: programList,
          streamSelectionProfileId: values.streamSelectionProfileId,
        },
        throwOnError: true,
      }),
  });

  const save = async (values: FillerListFormValues) => {
    try {
      await createFillerMutation.mutateAsync(values);
      await queryClient.invalidateQueries({
        predicate: invalidateTaggedQueries('Filler Lists'),
      });
      clearCurrentFillerList();
      await navigate({ to: '/library/fillers' });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error creating filler list. Check browser console for details.`,
        { variant: 'error', autoHideDuration: 6000 },
      );
    }
  };

  const form = useFillerListForm(defaultValues, save);
  const deleteProgramAtIndex = useCallback((idx: number) => {
    removeFillerListProgram(idx);
  }, []);

  return (
    <FillerListFormView
      form={form}
      defaultValues={defaultValues}
      isNew={true}
      title={<Trans>New Filler List</Trans>}
      programCount={programList.length}
      programsDirty={programsDirty}
      programsList={
        <ChannelLineupList
          type="selector"
          programListSelector={(s) => s.fillerListEditor.programList}
          enableDnd={false}
          enableRowEdit={false}
          showProgramCount
          deleteProgram={deleteProgramAtIndex}
          virtualListProps={{ width: '100%', height: 600, itemSize: 35 }}
        />
      }
      renderStreamSelectionProfile={(props) => (
        <StreamSelectionProfileSelect
          {...props}
          unassignedLabel={t`None (use the channel's profile)`}
        />
      )}
      onAddMedia={() => {
        updateCurrentFillerList(form.state.values);
        navigate({ to: '/library/fillers/new/programming' }).catch(
          console.warn,
        );
      }}
      onClearAllPrograms={() => clearCurrentFillerList()}
      onResetPrograms={() => resetFillerList()}
      onCancel={() => {
        clearCurrentFillerList();
        navigate({ to: '/library/fillers' }).catch(console.warn);
      }}
    />
  );
}
