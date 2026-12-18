import { renderWithProviders, screen } from '@/test/utils';
import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import type { SectionTabStatus } from './formStatus.ts';
import { SectionPanel, SectionTabs } from './SectionTabs.tsx';

const Demo = ({
  statuses = {},
}: {
  statuses?: Partial<Record<string, SectionTabStatus>>;
}) => {
  const [tab, setTab] = useState('server');
  const ids = ['server', 'logging', 'backups'];
  return (
    <>
      <SectionTabs
        aria-label="Sections"
        idPrefix="t"
        value={tab}
        onChange={setTab}
        tabs={ids.map((id) => ({ id, label: id, status: statuses[id] }))}
      />
      {ids.map((id) => (
        <SectionPanel key={id} idPrefix="t" id={id} value={tab}>
          <input aria-label={`${id} field`} />
        </SectionPanel>
      ))}
    </>
  );
};

describe('SectionTabs', () => {
  test('shows only the selected panel, and keeps the others mounted', async () => {
    const { user } = renderWithProviders(<Demo />);

    await user.type(screen.getByLabelText('server field'), 'kept');
    await user.click(screen.getByRole('tab', { name: 'logging' }));

    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('logging');
    expect(screen.getByLabelText('logging field')).toBeVisible();
    expect(screen.getByLabelText('server field')).not.toBeVisible();
    expect(screen.getByLabelText('server field')).toHaveValue('kept');
  });

  test('arrow keys move the selection', async () => {
    const { user } = renderWithProviders(<Demo />);

    await user.click(screen.getByRole('tab', { name: 'server' }));
    await user.keyboard('{ArrowRight}');

    expect(screen.getByRole('tab', { name: 'logging' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('dots name a change or an error on a tab', () => {
    renderWithProviders(
      <Demo statuses={{ logging: 'changed', backups: 'error' }} />,
    );

    expect(
      screen.getByRole('tab', { name: 'logging has changes' }),
    ).toBeVisible();
    expect(
      screen.getByRole('tab', { name: 'backups has an error' }),
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'server' })).toBeVisible();
  });
});
