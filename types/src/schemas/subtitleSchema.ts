import { z } from 'zod/v4';

export const SubtitleFilterSchema = z.enum([
  'none',
  'forced',
  'default',
  'any',
]);
