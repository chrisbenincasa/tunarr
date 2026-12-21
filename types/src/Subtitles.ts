import type { z } from 'zod/v4';
import type { SubtitleFilterSchema } from './schemas/subtitleSchema.js';

export type SubtitleFilter = z.infer<typeof SubtitleFilterSchema>;
