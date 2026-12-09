import type { z } from 'zod/v4';
import type {
  CreateRemoteProgramSchema,
  RemoteDurationBehaviorSchema,
  RemoteProgramSchema,
  RemoteStreamProviderSchema,
  UpdateRemoteProgramSchema,
} from './schemas/remoteSourceSchema.js';

export type RemoteStreamProvider = z.infer<typeof RemoteStreamProviderSchema>;
export type RemoteDurationBehavior = z.infer<
  typeof RemoteDurationBehaviorSchema
>;
export type CreateRemoteProgramRequest = z.infer<
  typeof CreateRemoteProgramSchema
>;
export type UpdateRemoteProgramRequest = z.infer<
  typeof UpdateRemoteProgramSchema
>;
export type RemoteProgram = z.infer<typeof RemoteProgramSchema>;
