import {
  defaultRule,
  type StreamSelectionProfileFormValues,
  type StreamSelectionRuleFormValues,
} from '@/components/profiles/streamSelectionFormTypes';
import { StreamSelectionPreviewPanel } from '@/components/profiles/StreamSelectionPreviewPanel';
import { StreamSelectionRuleEditor } from '@/components/profiles/StreamSelectionRuleEditor';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { PageHeader } from '@/components/ui/PageHeader.tsx';
import {
  CreateBar,
  FieldRow,
  FormSection,
  SaveBar,
} from '@/components/ui/patterns/Form';
import { Inspector } from '@/components/ui/patterns/Inspector';
import {
  getApiStreamSelectionProfilesByIdOptions,
  getApiStreamSelectionProfilesByIdQueryKey,
  getApiStreamSelectionProfilesQueryKey,
  postApiStreamSelectionProfilesMutation,
  putApiStreamSelectionProfilesByIdMutation,
} from '@/generated/@tanstack/react-query.gen';
import { postApiStreamSelectionProfilesValidateExpression } from '@/generated/sdk.gen';
import type { GetApiStreamSelectionProfilesByIdResponse } from '@/generated/types.gen';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { AddCircle, Science } from '@mui/icons-material';
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { isEqual } from 'lodash-es';
import { useSnackbar } from 'notistack';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Controller,
  FormProvider,
  useFieldArray,
  useForm,
} from 'react-hook-form';

const INSPECTOR_STORAGE_KEY = 'tunarr.streamSelection.inspectorOpen';

function readStoredInspectorOpen(fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(INSPECTOR_STORAGE_KEY);
    if (raw === 'true') {
      return true;
    }
    if (raw === 'false') {
      return false;
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return fallback;
}

function profileToFormValues(
  profile: GetApiStreamSelectionProfilesByIdResponse,
): StreamSelectionProfileFormValues {
  return {
    name: profile.name,
    rules: profile.rules.map((rule) => ({
      label: rule.label ?? '',
      condition: rule.condition,
      audioAction: rule.audioAction,
      subtitleAction: rule.subtitleAction,
    })),
  };
}

function formValuesToBody(values: StreamSelectionProfileFormValues) {
  return {
    name: values.name,
    rules: values.rules.map((rule) => {
      const audioAction = cleanAudioAction(rule.audioAction);
      const subtitleAction = cleanSubtitleAction(rule.subtitleAction);
      return {
        label: rule.label || undefined,
        condition: rule.condition,
        audioAction,
        subtitleAction,
      };
    }),
  };
}

function cleanAudioAction(
  action: StreamSelectionRuleFormValues['audioAction'],
) {
  switch (action.type) {
    case 'by_language':
      return {
        type: 'by_language' as const,
        languages: action.languages,
        preferChannels:
          action.preferChannels === '' ? undefined : action.preferChannels,
      };
    case 'by_title':
      return { type: 'by_title' as const, titleContains: action.titleContains };
    case 'default':
      return { type: 'default' as const };
  }
}

function cleanSubtitleAction(
  action: StreamSelectionRuleFormValues['subtitleAction'],
) {
  switch (action.type) {
    case 'by_language':
      return {
        type: 'by_language' as const,
        languages: action.languages,
        filterType: action.filterType,
        allowImageBased: action.allowImageBased,
        allowExternal: action.allowExternal,
      };
    case 'default':
      return { type: 'default' as const };
    case 'disable':
      return { type: 'disable' as const };
  }
}

interface Props {
  isNew: boolean;
}

export function StreamSelectionProfilePage({ isNew }: Props) {
  const navigate = useNavigate();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const { theme, tokens } = useThemeTokens();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const wide = useMediaQuery('(min-width: 1280px)');

  const params = useParams({ strict: false });
  const profileId = (params as Record<string, string | undefined>)['profileId'];

  const { data: existingProfile } = useQuery({
    ...getApiStreamSelectionProfilesByIdOptions({
      path: { id: profileId ?? '' },
    }),
    enabled: !isNew && profileId !== undefined,
  });

  const methods = useForm<StreamSelectionProfileFormValues>({
    mode: 'onChange',
    defaultValues: isNew
      ? { name: '', rules: [{ ...defaultRule }] }
      : existingProfile
        ? profileToFormValues(existingProfile)
        : undefined,
    values:
      !isNew && existingProfile
        ? profileToFormValues(existingProfile)
        : undefined,
  });

  const {
    control,
    handleSubmit,
    watch,
    formState: { isDirty, errors, isSubmitting },
    reset,
  } = methods;

  const locked = existingProfile?.locked ?? false;
  const currentRules = watch('rules');
  const lastTestedRulesRef = useRef<unknown>(null);

  const [inspectorOpen, setInspectorOpen] = useState(() =>
    readStoredInspectorOpen(wide),
  );
  const [rulesChangedSinceTest, setRulesChangedSinceTest] = useState(false);

  useEffect(() => {
    if (
      lastTestedRulesRef.current !== null &&
      !isEqual(currentRules, lastTestedRulesRef.current)
    ) {
      setRulesChangedSinceTest(true);
    }
  }, [currentRules]);

  const toggleInspector = useCallback((next: boolean) => {
    setInspectorOpen(next);
    try {
      window.localStorage.setItem(INSPECTOR_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  const { fields, append, remove, move } = useFieldArray({
    control,
    name: 'rules',
  });

  const [expandedRule, setExpandedRule] = useState<number | null>(
    isNew ? 0 : null,
  );

  const createMutation = useMutation({
    ...postApiStreamSelectionProfilesMutation(),
    onSuccess: async (data) => {
      snackbar.enqueueSnackbar(t`Profile created`, { variant: 'success' });
      await queryClient.invalidateQueries({
        queryKey: getApiStreamSelectionProfilesQueryKey(),
      });
      await navigate({
        to: '/profiles/stream-selection/$profileId',
        params: { profileId: data.uuid },
      });
    },
  });

  const updateMutation = useMutation({
    ...putApiStreamSelectionProfilesByIdMutation(),
    onSuccess: async (_data, { path }) => {
      snackbar.enqueueSnackbar(t`Profile saved`, { variant: 'success' });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getApiStreamSelectionProfilesQueryKey(),
        }),
        queryClient.invalidateQueries({
          queryKey: getApiStreamSelectionProfilesByIdQueryKey({ path }),
        }),
      ]);
      reset(methods.getValues());
    },
  });

  const duplicate = useCallback(() => {
    if (!existingProfile) {
      return;
    }
    createMutation.mutate({
      body: {
        name: t`Copy of ${existingProfile.name}`,
        rules: existingProfile.rules,
      },
    });
  }, [createMutation, existingProfile]);

  const onSubmit = useCallback(
    (values: StreamSelectionProfileFormValues) => {
      const body = formValuesToBody(values);
      if (isNew) {
        createMutation.mutate({ body });
      } else if (profileId) {
        updateMutation.mutate({ body, path: { id: profileId } });
      }
    },
    [isNew, profileId, createMutation, updateMutation],
  );

  const validateCondition = useCallback(
    async (expression: string): Promise<string | undefined> => {
      try {
        const { data } = await postApiStreamSelectionProfilesValidateExpression(
          {
            body: { expression },
          },
        );
        if (data && 'valid' in data && data.valid) {
          return undefined;
        }
        const errorData = data as { valid: false; error?: string } | undefined;
        return errorData?.error ?? t`Invalid expression`;
      } catch {
        return t`Failed to validate expression`;
      }
    },
    [],
  );

  const handleAddRule = useCallback(() => {
    append({ ...defaultRule });
    setExpandedRule(fields.length);
  }, [append, fields.length]);

  const errorCount = Object.keys(errors).length;
  const pageTitle = isNew ? (
    <Trans>New Stream Selection Profile</Trans>
  ) : locked ? (
    <Trans>View Stream Selection Profile</Trans>
  ) : (
    <Trans>Edit Stream Selection Profile</Trans>
  );

  return (
    <Box>
      <Breadcrumbs sx={{ mb: 1.5 }}>
        <Typography
          component={Link}
          to="/profiles/stream-selection"
          color="inherit"
          sx={{
            textDecoration: 'none',
            '&:hover': { textDecoration: 'underline' },
          }}
        >
          <Trans>Stream Selection Profiles</Trans>
        </Typography>
        <Typography color="text.primary">
          {isNew ? <Trans>New Profile</Trans> : (existingProfile?.name ?? '')}
        </Typography>
      </Breadcrumbs>

      {!phone && (
        <PageHeader
          title={pageTitle}
          actions={
            <Button
              variant={inspectorOpen ? 'contained' : 'outlined'}
              startIcon={<Science />}
              aria-pressed={inspectorOpen}
              onClick={() => toggleInspector(!inspectorOpen)}
            >
              <Trans>Test rules</Trans>
              {!inspectorOpen && rulesChangedSinceTest && (
                <Box
                  component="span"
                  aria-label={t`rules changed since last run`}
                  sx={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    backgroundColor: tokens.accent,
                    ml: 1,
                  }}
                />
              )}
            </Button>
          }
        />
      )}

      {locked && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={duplicate}>
              <Trans>Duplicate</Trans>
            </Button>
          }
        >
          <Trans>
            This profile is built into Tunarr and cannot be changed. Duplicate
            it to make a version you can edit.
          </Trans>
        </Alert>
      )}

      <FormProvider {...methods}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
          <Box
            component="form"
            onSubmit={handleSubmit(onSubmit)}
            sx={{ flex: 1, minWidth: 0 }}
          >
            <Stack spacing={2}>
              <FormSection title={<Trans>General</Trans>}>
                <Controller
                  control={control}
                  name="name"
                  rules={{ required: t`Profile name is required` }}
                  render={({ field, fieldState: { error } }) => (
                    <FieldRow
                      label={<Trans>Profile Name</Trans>}
                      error={error?.message}
                    >
                      {(ids) => (
                        <TextField
                          {...field}
                          id={ids.controlId}
                          disabled={locked}
                          error={!!error}
                          fullWidth
                          slotProps={{
                            htmlInput: {
                              'aria-describedby': error
                                ? ids.errorId
                                : undefined,
                              'aria-invalid': !!error,
                            },
                          }}
                        />
                      )}
                    </FieldRow>
                  )}
                />
              </FormSection>

              <FormSection
                title={<Trans>Rules</Trans>}
                description={
                  <Trans>
                    Rules are evaluated in order. The first rule whose condition
                    matches determines the audio and subtitle streams for
                    playback.
                  </Trans>
                }
                action={
                  !locked ? (
                    <Button
                      variant="outlined"
                      size="small"
                      startIcon={<AddCircle />}
                      onClick={handleAddRule}
                    >
                      <Trans>Add Rule</Trans>
                    </Button>
                  ) : undefined
                }
              >
                <Stack spacing={1} sx={{ p: 2 }}>
                  {fields.map((field, index) => (
                    <StreamSelectionRuleEditor
                      key={field.id}
                      index={index}
                      totalRules={fields.length}
                      expanded={expandedRule === index}
                      onToggleExpand={() =>
                        setExpandedRule(expandedRule === index ? null : index)
                      }
                      onMoveUp={() => {
                        move(index, index - 1);
                        setExpandedRule(index - 1);
                      }}
                      onMoveDown={() => {
                        move(index, index + 1);
                        setExpandedRule(index + 1);
                      }}
                      onRemove={() => {
                        remove(index);
                        if (expandedRule === index) {
                          setExpandedRule(null);
                        } else if (
                          expandedRule !== null &&
                          expandedRule > index
                        ) {
                          setExpandedRule(expandedRule - 1);
                        }
                      }}
                      onValidateCondition={validateCondition}
                      readOnly={locked}
                    />
                  ))}
                </Stack>
              </FormSection>
            </Stack>

            {!locked &&
              (isNew ? (
                <CreateBar
                  layout={phone ? 'phone' : 'desktop'}
                  title={<Trans>New stream selection profile</Trans>}
                  createLabel={<Trans>Create Profile</Trans>}
                  errors={errorCount}
                  creating={isSubmitting}
                  onCreate={() => void handleSubmit(onSubmit)()}
                  onCancel={() => {
                    navigate({ to: '/profiles/stream-selection' }).catch(
                      console.warn,
                    );
                  }}
                />
              ) : (
                <SaveBar
                  layout={phone ? 'phone' : 'desktop'}
                  changes={isDirty ? 1 : 0}
                  errors={errorCount}
                  saving={isSubmitting}
                  onSave={() => void handleSubmit(onSubmit)()}
                  onReset={() =>
                    reset(
                      existingProfile
                        ? profileToFormValues(existingProfile)
                        : undefined,
                    )
                  }
                />
              ))}
          </Box>

          {/* Outside the form so Enter in the program search cannot submit it */}
          <Inspector
            open={inspectorOpen}
            title={<Trans>Test rules</Trans>}
            onClose={() => toggleInspector(false)}
          >
            <StreamSelectionPreviewPanel
              embedded
              getRules={() => {
                lastTestedRulesRef.current = structuredClone(
                  methods.getValues('rules'),
                );
                setRulesChangedSinceTest(false);
                return formValuesToBody(methods.getValues()).rules;
              }}
              validateRules={() => methods.trigger('rules')}
            />
          </Inspector>
        </Stack>

        {!isNew && !locked && <UnsavedNavigationAlert isDirty={isDirty} />}
      </FormProvider>
    </Box>
  );
}
