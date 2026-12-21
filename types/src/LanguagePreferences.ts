import type z from 'zod/v4';
import type { LanguagePreferenceSchema } from './schemas/settingsSchemas.js';

export type LanguagePreference = z.infer<typeof LanguagePreferenceSchema>;
