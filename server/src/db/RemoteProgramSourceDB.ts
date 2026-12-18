import { KEYS } from '@/types/inject.js';
import { isNonEmptyString } from '@/util/index.js';
import type {
  CreateRemoteProgramRequest,
  RemoteProgram,
  UpdateRemoteProgramRequest,
} from '@tunarr/types';
import { isValidRemoteProviderBehavior } from '@tunarr/types/schemas';
import { and, count, desc, eq } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import { v4 } from 'uuid';
import type { MediaSourceName } from './schema/base.ts';
import { ProgramSourceType } from './schema/base.ts';
import type { ProgramOrm } from './schema/Program.ts';
import { Program, ProgramType } from './schema/Program.ts';
import type { RemoteProgramSourceOrm } from './schema/RemoteProgramSource.ts';
import { RemoteProgramSource } from './schema/RemoteProgramSource.ts';
import type { DrizzleDBAccess } from './schema/index.ts';

export type RemoteProgramWithSource = {
  program: ProgramOrm;
  source: RemoteProgramSourceOrm;
};

export function toRemoteProgramDto(
  row: RemoteProgramWithSource,
): RemoteProgram {
  return {
    id: row.program.uuid,
    title: row.program.title,
    description: row.program.summary ?? undefined,
    thumbnailUrl: row.source.thumbnailUrl ?? undefined,
    streamUrl: row.source.streamUrl,
    provider: row.source.provider,
    durationBehavior: row.source.durationBehavior,
    durationMs: row.program.duration,
    qualityPreference: row.source.qualityPreference ?? undefined,
    lastProbeAt: row.source.lastProbeAt ?? undefined,
    createdAt: row.source.createdAt,
    updatedAt: row.source.updatedAt,
  };
}

@injectable()
export class RemoteProgramSourceDB {
  constructor(@inject(KEYS.DrizzleDB) private drizzle: DrizzleDBAccess) {}

  create(data: CreateRemoteProgramRequest): RemoteProgramWithSource {
    if (!isValidRemoteProviderBehavior(data.provider, data.durationBehavior)) {
      throw new Error(
        `Provider '${data.provider}' does not support durationBehavior '${data.durationBehavior}'`,
      );
    }

    const now = Date.now();
    const programUuid = v4();
    const sourceUuid = v4();
    const duration = Math.max(1, Math.floor(data.durationMs));

    return this.drizzle.transaction((tx) => {
      const [program] = tx
        .insert(Program)
        .values({
          uuid: programUuid,
          createdAt: now,
          updatedAt: now,
          canonicalId: programUuid,
          duration,
          externalKey: programUuid,
          externalSourceId: ProgramSourceType.RemoteStream as MediaSourceName,
          sourceType: ProgramSourceType.RemoteStream,
          type: ProgramType.RemoteStream,
          title: data.title,
          summary: data.description ?? null,
          icon: data.thumbnailUrl ?? null,
          state: 'ok',
        })
        .returning()
        .all();

      const [source] = tx
        .insert(RemoteProgramSource)
        .values({
          uuid: sourceUuid,
          programId: programUuid,
          streamUrl: data.streamUrl,
          provider: data.provider,
          durationBehavior: data.durationBehavior,
          qualityPreference: isNonEmptyString(data.qualityPreference)
            ? data.qualityPreference
            : null,
          thumbnailUrl: data.thumbnailUrl ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .all();

      if (!program || !source) {
        throw new Error('Failed to insert remote program source');
      }

      return { program, source };
    });
  }

  async getByProgramId(
    programId: string,
  ): Promise<RemoteProgramWithSource | undefined> {
    const rows = await this.drizzle
      .select({
        program: Program,
        source: RemoteProgramSource,
      })
      .from(RemoteProgramSource)
      .innerJoin(Program, eq(RemoteProgramSource.programId, Program.uuid))
      .where(eq(RemoteProgramSource.programId, programId))
      .limit(1);

    return rows[0];
  }

  async getById(uuid: string): Promise<RemoteProgramWithSource | undefined> {
    const rows = await this.drizzle
      .select({
        program: Program,
        source: RemoteProgramSource,
      })
      .from(RemoteProgramSource)
      .innerJoin(Program, eq(RemoteProgramSource.programId, Program.uuid))
      .where(eq(RemoteProgramSource.uuid, uuid))
      .limit(1);

    return rows[0];
  }

  update(
    programId: string,
    data: UpdateRemoteProgramRequest,
  ): RemoteProgramWithSource | undefined {
    return this.drizzle.transaction((tx) => {
      const existing = tx
        .select({
          program: Program,
          source: RemoteProgramSource,
        })
        .from(RemoteProgramSource)
        .innerJoin(Program, eq(RemoteProgramSource.programId, Program.uuid))
        .where(eq(RemoteProgramSource.programId, programId))
        .limit(1)
        .all()[0];

      if (!existing) {
        return;
      }

      const nextProvider = data.provider ?? existing.source.provider;
      const nextBehavior =
        data.durationBehavior ?? existing.source.durationBehavior;

      if (!isValidRemoteProviderBehavior(nextProvider, nextBehavior)) {
        throw new Error(
          `Provider '${nextProvider}' does not support durationBehavior '${nextBehavior}'`,
        );
      }

      const now = Date.now();

      const programUpdates: Partial<typeof Program.$inferInsert> = {
        updatedAt: now,
      };
      if (data.title !== undefined) {
        programUpdates.title = data.title;
      }
      if (data.description !== undefined) {
        programUpdates.summary = data.description ?? null;
      }
      if (data.thumbnailUrl !== undefined) {
        programUpdates.icon = data.thumbnailUrl ?? null;
      }
      if (data.durationMs !== undefined) {
        programUpdates.duration = Math.max(1, Math.floor(data.durationMs));
      }

      const [program] = tx
        .update(Program)
        .set(programUpdates)
        .where(eq(Program.uuid, programId))
        .returning()
        .all();

      const sourceUpdates: Partial<typeof RemoteProgramSource.$inferInsert> = {
        updatedAt: now,
      };
      if (data.streamUrl !== undefined) {
        sourceUpdates.streamUrl = data.streamUrl;
      }
      if (data.provider !== undefined) {
        sourceUpdates.provider = data.provider;
      }
      if (data.durationBehavior !== undefined) {
        sourceUpdates.durationBehavior = data.durationBehavior;
      }
      const normalizedQualityPreference =
        data.qualityPreference !== undefined
          ? isNonEmptyString(data.qualityPreference)
            ? data.qualityPreference
            : null
          : undefined;
      if (normalizedQualityPreference !== undefined) {
        sourceUpdates.qualityPreference = normalizedQualityPreference;
      }
      if (data.thumbnailUrl !== undefined) {
        sourceUpdates.thumbnailUrl = data.thumbnailUrl ?? null;
      }

      const existingQualityPreference = isNonEmptyString(
        existing.source.qualityPreference,
      )
        ? existing.source.qualityPreference
        : null;

      const streamIdentityChanged =
        (data.streamUrl !== undefined &&
          data.streamUrl !== existing.source.streamUrl) ||
        (data.provider !== undefined &&
          data.provider !== existing.source.provider) ||
        (normalizedQualityPreference !== undefined &&
          normalizedQualityPreference !== existingQualityPreference);

      if (streamIdentityChanged) {
        sourceUpdates.lastProbeResult = null;
        sourceUpdates.lastProbeAt = null;
      }

      const [source] = tx
        .update(RemoteProgramSource)
        .set(sourceUpdates)
        .where(eq(RemoteProgramSource.programId, programId))
        .returning()
        .all();

      if (!program || !source) {
        return;
      }

      return { program, source };
    });
  }

  async updateProbeResult(
    programId: string,
    probeResultJson: string,
    probedAt: number = Date.now(),
  ): Promise<RemoteProgramSourceOrm | undefined> {
    const rows = await this.drizzle
      .update(RemoteProgramSource)
      .set({
        lastProbeResult: probeResultJson,
        lastProbeAt: probedAt,
        updatedAt: probedAt,
      })
      .where(eq(RemoteProgramSource.programId, programId))
      .returning();

    return rows[0];
  }

  async delete(programId: string): Promise<boolean> {
    const rows = await this.drizzle
      .delete(Program)
      .where(
        and(
          eq(Program.uuid, programId),
          eq(Program.type, ProgramType.RemoteStream),
        ),
      )
      .returning({ uuid: Program.uuid });

    return rows.length > 0;
  }

  async listAll(opts?: {
    page?: number;
    limit?: number;
  }): Promise<{ items: RemoteProgramWithSource[]; total: number }> {
    const page = Math.max(1, opts?.page ?? 1);
    const limit = Math.max(1, opts?.limit ?? 50);
    const offset = (page - 1) * limit;

    const [totalRow] = await this.drizzle
      .select({ value: count() })
      .from(RemoteProgramSource);

    const items = await this.drizzle
      .select({
        program: Program,
        source: RemoteProgramSource,
      })
      .from(RemoteProgramSource)
      .innerJoin(Program, eq(RemoteProgramSource.programId, Program.uuid))
      .orderBy(desc(RemoteProgramSource.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      items,
      total: totalRow?.value ?? 0,
    };
  }
}
