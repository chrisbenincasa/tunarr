import { Box } from '@mui/material';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { FormEvent } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SearchFilterBuilder } from './SearchFilterBuilder.tsx';
import type { SearchForm } from './SearchInput.tsx';

type StoryArgs = {
  expression: string;
  onSubmit: () => void;
};

function FilterStory({ expression, onSubmit }: StoryArgs) {
  const formMethods = useForm<SearchForm>({
    defaultValues: {
      keywords: '',
      filter: { type: 'text', expression },
      queryBuilderType: 'text',
    },
    mode: 'onChange',
  });
  return (
    <Box
      component="form"
      sx={{ maxWidth: 900 }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <FormProvider {...formMethods}>
        <SearchFilterBuilder />
      </FormProvider>
    </Box>
  );
}

const longFilter =
  '(type = "movie" AND genre in ["Sci-Fi", "Sci-Fi & Fantasy", "Science Fiction", "robot", "alien", "space"]) AND (studio !~ "Marvel Studios" AND studio !~ "Video Brinquedo") AND (title !~ "The Hunger Games" AND title != "Promare") AND (rating not in ["G", "PG", "TV-G", "TV-PG", "TV-Y", "TV-Y7"] AND (studio !~ "Walt Disney Animation Studios" AND studio !~ "Nickelodeon"))';

const handIndentedFilter = `(
\t\ttype = "movie"
\tAND genre in ["Sci-Fi", "Sci-Fi & Fantasy", "Science Fiction"])
AND (
\t\tstudio !~ "Marvel Studios"
\tAND title != "The Rocky Horror Picture Show"
)`;

const meta = {
  title: 'Search/SearchFilterBuilder',
  component: FilterStory,
  args: {
    expression: longFilter,
    onSubmit: fn(),
  },
} satisfies Meta<typeof FilterStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  args: { expression: '' },
};

export const ShortFilter: Story = {
  args: { expression: 'type = "movie" AND year >= 1980' },
};

export const LongFilter: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const box = canvas.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Filter',
    });
    const format = canvas.getByRole('button', { name: 'Format filter' });
    await userEvent.click(format);
    await expect(box.value).toContain('\n');
    await userEvent.click(format);
    await expect(box.value).toBe(longFilter);
  },
};

export const HandIndentedFilter: Story = {
  args: { expression: handIndentedFilter },
};

export const InvalidLongFilter: Story = {
  args: { expression: `${longFilter} AND (` },
};
