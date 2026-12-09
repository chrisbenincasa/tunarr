import { z } from 'zod/v4';

export const RemoteStreamProviders = ['raw', 'yt-dlp', 'streamlink'] as const;

export const RemoteDurationBehaviors = ['finite', 'live'] as const;

export const RemoteStreamProviderSchema = z.enum(RemoteStreamProviders);

export const RemoteDurationBehaviorSchema = z.enum(RemoteDurationBehaviors);

export type RemoteStreamProvider = z.infer<typeof RemoteStreamProviderSchema>;
export type RemoteDurationBehavior = z.infer<
  typeof RemoteDurationBehaviorSchema
>;

export function isValidRemoteProviderBehavior(
  provider: RemoteStreamProvider,
  durationBehavior: RemoteDurationBehavior,
): boolean {
  switch (provider) {
    case 'raw':
      return true;
    case 'yt-dlp':
      return durationBehavior === 'finite';
    case 'streamlink':
      return durationBehavior === 'live';
  }
}

const BaseRemoteProgramInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  thumbnailUrl: z.string().url().optional(),
  streamUrl: z.string().min(1),
  provider: RemoteStreamProviderSchema,
  durationBehavior: RemoteDurationBehaviorSchema,
  // Always required: probed or manual for finite, user-set for live
  durationMs: z.number().positive(),
  qualityPreference: z.string().optional(),
});

export const CreateRemoteProgramSchema =
  BaseRemoteProgramInputSchema.superRefine((data, ctx) => {
    if (!isValidRemoteProviderBehavior(data.provider, data.durationBehavior)) {
      ctx.addIssue({
        code: 'custom',
        path: ['durationBehavior'],
        message: `Provider '${data.provider}' does not support durationBehavior '${data.durationBehavior}'`,
      });
    }
  });

export const UpdateRemoteProgramSchema = BaseRemoteProgramInputSchema.partial();

export const RemoteProgramSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  thumbnailUrl: z.string().optional(),
  streamUrl: z.string(),
  provider: RemoteStreamProviderSchema,
  durationBehavior: RemoteDurationBehaviorSchema,
  durationMs: z.number().positive(),
  qualityPreference: z.string().optional(),
  lastProbeAt: z.number().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
