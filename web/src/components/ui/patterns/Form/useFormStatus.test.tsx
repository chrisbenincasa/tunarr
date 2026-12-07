import { useAppForm } from '@/hooks/form.ts';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { useFormStatus } from './useFormStatus.ts';

const sections = [
  { id: 'server', fields: ['server'] },
  { id: 'logging', fields: ['logging'] },
] as const;

const initial = { server: { url: '' }, logging: { level: 'info' } };

const setup = () =>
  renderHook(
    ({ defaultValues }) => {
      const form = useAppForm({
        defaultValues,
        validators: {
          onChange: ({ value }) =>
            value.server.url.startsWith('http') || value.server.url === ''
              ? undefined
              : { fields: { 'server.url': 'Bad URL' } },
        },
      });
      return { form, status: useFormStatus(form, defaultValues, sections) };
    },
    { initialProps: { defaultValues: initial } },
  );

describe('useFormStatus', () => {
  test('counts changes per section, and drops an undone edit', () => {
    const { result } = setup();

    act(() => result.current.form.setFieldValue('logging.level', 'debug'));
    expect(result.current.status.changes).toBe(1);
    expect(result.current.status.sections.logging.changes).toBe(1);
    expect(result.current.status.isChanged('logging.level')).toBe(true);

    act(() => result.current.form.setFieldValue('logging.level', 'info'));
    expect(result.current.status.changes).toBe(0);
  });

  test('counts form-level errors on fields that are not mounted', () => {
    const { result } = setup();

    act(() => result.current.form.setFieldValue('server.url', 'nope'));

    expect(result.current.status.errors).toBe(1);
    expect(result.current.status.sections.server.errors).toBe(1);
  });

  test('new defaults after a save become the baseline', () => {
    const { result, rerender } = setup();
    const saved = { server: { url: '' }, logging: { level: 'debug' } };

    act(() => result.current.form.setFieldValue('logging.level', 'debug'));
    rerender({ defaultValues: saved });
    act(() => result.current.form.reset(saved));
    expect(result.current.status.changes).toBe(0);

    act(() => result.current.form.setFieldValue('logging.level', 'info'));
    expect(result.current.status.isChanged('logging.level')).toBe(true);
  });
});
