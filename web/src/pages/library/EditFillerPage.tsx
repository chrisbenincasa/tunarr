import ChannelLineupList from '@/components/channel_config/ChannelLineupList.tsx';
import {
  type FillerListFormValues,
  fillerListFormSections,
  toFillerListFormValues,
  useFillerListForm,
} from '@/components/fillers/fillerListForm.ts';
import { FillerListFormView } from '@/components/fillers/FillerListFormView.tsx';
import { StreamSelectionProfileSelect } from '@/components/profiles/StreamSelectionProfileSelect.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import { putApiFillerListsById } from '@/generated/sdk.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useFillerListWithProgramming } from '@/hooks/useFillerLists.ts';
import { Route } from '@/routes/library/fillers_/$fillerId/edit.tsx';
import { removeFillerListProgram } from '@/store/entityEditor/util.ts';
import {
  clearCurrentFillerList,
  resetFillerList,
  setCurrentFillerList,
} from '@/store/fillerListEditor/action.ts';
import useStore from '@/store/index.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FillerList } from '@tunarr/types';
import { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';

export default function EditFillerPage() {
  const { fillerId } = Route.useParams();
  const [{ data: fillerList }] = useFillerListWithProgramming(fillerId);
  return <EditFillerContent key={fillerList.id} fillerList={fillerList} />;
}

const EditFillerContent = ({ fillerList }: { fillerList: FillerList }) => {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const {
    programList,
    dirty: { programs: programsDirty },
  } = useStore((s) => s.fillerListEditor);
  const [defaultValues, setDefaultValues] = useState<FillerListFormValues>(() =>
    toFillerListFormValues(fillerList),
  );

  const saveFillerMutation = useMutation({
    mutationKey: ['fillers', fillerList.id],
    mutationFn: (values: FillerListFormValues) =>
      putApiFillerListsById({
        path: { id: fillerList.id },
        body: {
          name: values.name,
          programs: programList,
          streamSelectionProfileId: values.streamSelectionProfileId,
        },
        throwOnError: true,
      }),
  });

  const save = async (values: FillerListFormValues) => {
    const { data } = await saveFillerMutation.mutateAsync(values);
    await queryClient.invalidateQueries({
      predicate: invalidateTaggedQueries('Filler Lists'),
    });
    const next = toFillerListFormValues({ ...fillerList, ...data });
    flushSync(() => setDefaultValues(next));
    form.reset(next);
    setCurrentFillerList({ ...fillerList, ...data }, programList);
  };

  const form = useFillerListForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, fillerListFormSections);
  const deleteProgramAtIndex = useCallback((idx: number) => {
    removeFillerListProgram(idx);
  }, []);

  return (
    <>
      <FillerListFormView
        form={form}
        defaultValues={defaultValues}
        isNew={false}
        title={fillerList.name}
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
            helperText={t`Chooses audio and subtitle streams when programs from this list play as filler.`}
          />
        )}
        onAddMedia={() => {
          navigate({
            to: '/library/fillers/$fillerId/programming',
            params: { fillerId: fillerList.id },
          }).catch(console.warn);
        }}
        onClearAllPrograms={() => clearCurrentFillerList()}
        onResetPrograms={() => resetFillerList()}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0 || programsDirty} />
    </>
  );
};
