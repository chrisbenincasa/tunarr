import type { BaseDrizzleDBAccess } from '@/db/schema/index.js';
import Migration1735044379_AddHlsDirect from '@/migration/db/Migration1735044379_AddHlsDirect.js';
import type { Migration, MigrationProvider } from 'kysely';
import { CompiledQuery } from 'kysely';
import { mapValues } from 'lodash-es';
import type { Dictionary } from 'ts-essentials';
import { match } from 'ts-pattern';
import LegacyMigration0 from './db/LegacyMigration0.ts';
import LegacyMigration1 from './db/LegacyMigration1.ts';
import LegacyMigration10 from './db/LegacyMigration10.ts';
import LegacyMigration11 from './db/LegacyMigration11.ts';
import LegacyMigration12 from './db/LegacyMigration12.ts';
import LegacyMigration13 from './db/LegacyMigration13.ts';
import LegacyMigration14 from './db/LegacyMigration14.ts';
import LegacyMigration15 from './db/LegacyMigration15.ts';
import LegacyMigration16 from './db/LegacyMigration16.ts';
import LegacyMigration2 from './db/LegacyMigration2.ts';
import LegacyMigration3 from './db/LegacyMigration3.ts';
import LegacyMigration4 from './db/LegacyMigration4.ts';
import LegacyMigration5 from './db/LegacyMigration5.ts';
import LegacyMigration6 from './db/LegacyMigration6.ts';
import LegacyMigration7 from './db/LegacyMigration7.ts';
import LegacyMigration8 from './db/LegacyMigration8.ts';
import LegacyMigration9 from './db/LegacyMigration9.ts';
import Migration1730806741 from './db/Migration1730806741.ts';
import Migration1731982492 from './db/Migration1731982492.ts';
import Migration1732969335_AddTranscodeConfig from './db/Migration1732969335_AddTranscodeConfig.ts';
import Migration1738604866_AddEmby from './db/Migration1738604866_AddEmby.ts';
import Migration1740691984_ProgramMediaSourceId from './db/Migration1740691984_ProgramMediaSourceId.ts';
import Migration1741297998_AddProgramIndexes from './db/Migration1741297998_AddProgramIndexes.ts';
import Migration1741658292_MediaSourceIndex from './db/Migration1741658292_MediaSourceIndex.ts';
import Migration1744918641_AddMediaSourceUserInfo from './db/Migration1744918641_AddMediaSourceUserInfo.ts';
import Migration1745007030_ReaddMissingProgramExternalIdIndexes from './db/Migration1745007030_ReaddMissingProgramExternalIdIndexes.ts';
import Migration1746042667_AddSubtitles from './db/Migration1746042667_AddSubtitles.ts';
import Migration1746123876_ReworkSubtitleFilter from './db/Migration1746123876_ReworkSubtitleFilter.ts';
import Migration1746128022_FixSubtitlePriorityType from './db/Migration1746128022_FixSubtitlePriorityType.ts';
import Migration1748345299_AddMoreProgramTypes from './db/Migration1748345299_AddMoreProgramTypes.ts';
import Migration1756312561_InitialAdvancedTranscodeConfig from './db/Migration1756312561_InitialAdvancedTranscodeConfig.ts';
import Migration1758570688_AddLocalLibraries from './db/Migration1758570688_AddLocalLibraries.ts';
import Migration1758732083_FixLocalLibraryPath from './db/Migration1758732083_FixLocalLibraryPath.ts';
import Migration1758903045_FixLocalLibraryPathAgain from './db/Migration1758903045_FixLocalLibraryPathAgain.ts';
import Migration1759170884_AddArtworkAndMore from './db/Migration1759170884_AddArtworkAndMore.ts';
import Migration1759518565_AddProgramSubtitles from './db/Migration1759518565_AddProgramSubtitles.ts';
import Migration1760129429_AddProgramGroupingSourceType from './db/Migration1760129429_AddProgramGroupingSourceType.ts';
import Migration1760213210_AddMoreProgramGroupingFields from './db/Migration1760213210_AddMoreProgramGroupingFields.ts';
import Migration1760455673_UpdateForeignKeyCasacades from './db/Migration1760455673_UpdateForeignKeyCasacades.ts';
import Migration1762205138_AddCredits from './db/Migration1762205138_AddCredits.ts';
import Migration1762205207_ArtworkCachePathNullable from './db/Migration1762205207_ArtworkCachePathNullable.ts';
import Migration1763585155_AddProgramForeignKeys from './db/Migration1763585155_AddProgramForeignKeys.ts';
import Migration1763673215_MoreProgramForeignKeys from './db/Migration1763673215_MoreProgramForeignKeys.ts';
import Migration1763749592_AddProgramState from './db/Migration1763749592_AddProgramState.ts';
import Migration1764022266_AddCreditGroupingIndex from './db/Migration1764022266_AddCreditGroupingIndex.ts';
import Migration1764022464_AddArtworkIndexes from './db/Migration1764022464_AddArtworkIndexes.ts';
import Migration1767300603_AddExternalCollections from './db/Migration1767300603_AddExternalCollections.ts';
import Migration1771271020_FixCustomShowContentKey from './db/Migration1771271020_FixCustomShowContentKey.ts';
import { makeMigrationFromSqlFile } from './db/util.ts';

export const LegacyMigrationNameToNewMigrationName = [
  ['Migration20240124115044', '_Legacy_Migration00'],
  ['Migration20240126165808', '_Legacy_Migration01'],
  ['Migration20240221201014', '_Legacy_Migration02'],
  ['Migration20240308184352', '_Legacy_Migration03'],
  ['Migration20240319192121', '_Legacy_Migration04'],
  ['Migration20240404182303', '_Legacy_Migration05'],
  ['Migration20240411104034', '_Legacy_Migration06'],
  ['Migration20240416113447', '_Legacy_Migration07'],
  // I dont know why this is duped, but it is...
  // this is not a bug!
  ['Migration20240422195031', '_Legacy_Migration08'],
  ['Migration20240423195250', '_Legacy_Migration08_dupe'],
  ['Migration20240531155641', '_Legacy_Migration09'],
  // Started using names here
  ['Add new external ID types to program_external_id', '_Legacy_Migration10'],
  ['Program External ID partial indexes', '_Legacy_Migration11'],
  ['Force regenerate program_external_id table', '_Legacy_Migration12'],
  ['rename_plex_server_settings_table', '_Legacy_Migration13'],
  ['add_jellyfin_sources', '_Legacy_Migration14'],
  ['add_channel_stream_mode', '_Legacy_Migration15'],
  ['cascade_channel_filler_show_deletes', '_Legacy_Migration16'],
] as const;

const FirstMigration: TunarrDatabaseMigrationLegacy = {
  async up(db) {
    await db.executeQuery(CompiledQuery.raw('select 1;'));
  },
  kyselyOnly: true,
};

export class DirectMigrationProvider implements MigrationProvider {
  getMigrations(): Promise<Record<string, TunarrDatabaseMigration>> {
    return Promise.resolve(this.getMigrationsSync());
  }
  // Kysely migrations are strictly run in alphanumeric asc order
  // We need to ensure migrations pre-kyesely (from mikro-orm)
  // are run FIRST and in the correct order, in order to have a smooth
  // transition away. Legacy migrations are thus prefixed with '_'
  // to ensure they are always run first
  getMigrationsSync(): Record<string, TunarrDatabaseMigration> {
    return mapValues<
      Dictionary<TunarrDatabaseMigration>,
      TunarrDatabaseMigration
    >(
      {
        _ALWAYS_FIRST: FirstMigration,
        _Legacy_Migration00: LegacyMigration0,
        _Legacy_Migration01: LegacyMigration1,
        _Legacy_Migration02: LegacyMigration2,
        _Legacy_Migration03: LegacyMigration3,
        _Legacy_Migration04: LegacyMigration4,
        _Legacy_Migration05: LegacyMigration5,
        _Legacy_Migration06: LegacyMigration6,
        _Legacy_Migration07: LegacyMigration7,
        _Legacy_Migration08: LegacyMigration8,
        _Legacy_Migration08_dupe: {
          async up() {
            // NO-OP
          },
          kyselyOnly: true,
        } satisfies TunarrDatabaseMigrationLegacy,
        _Legacy_Migration09: LegacyMigration9,
        _Legacy_Migration10: LegacyMigration10,
        _Legacy_Migration11: LegacyMigration11,
        _Legacy_Migration12: LegacyMigration12,
        _Legacy_Migration13: LegacyMigration13,
        _Legacy_Migration14: LegacyMigration14,
        _Legacy_Migration15: LegacyMigration15,
        _Legacy_Migration16: LegacyMigration16,
        migration1730806741: Migration1730806741,
        migration1731982492: Migration1731982492,
        migration1732969335: Migration1732969335_AddTranscodeConfig,
        migration1735044379: Migration1735044379_AddHlsDirect,
        migration1738604866: Migration1738604866_AddEmby,
        migration1740691984: Migration1740691984_ProgramMediaSourceId,
        migration1741297998: Migration1741297998_AddProgramIndexes,
        migration1741658292: Migration1741658292_MediaSourceIndex,
        migration1744918641: Migration1744918641_AddMediaSourceUserInfo,
        migration1745007030:
          Migration1745007030_ReaddMissingProgramExternalIdIndexes,

        migration1746042667: Migration1746042667_AddSubtitles,
        migration1746123876: Migration1746123876_ReworkSubtitleFilter,
        migration1746128022: Migration1746128022_FixSubtitlePriorityType,
        migration1748345299: Migration1748345299_AddMoreProgramTypes,
        migration1756312561: Migration1756312561_InitialAdvancedTranscodeConfig,
        // Migration1756381281_AddLibraries.ts
        migration1756381281: makeMigrationFromSqlFile(
          './sql/0010_lazy_nova.sql',
        ),
        // AddProgramMediaSources
        migration1757704591: makeMigrationFromSqlFile(
          './sql/0011_stormy_stark_industries.sql',
        ),
        // AddProgramMedia
        migration1758203109: makeMigrationFromSqlFile(
          './sql/0012_yielding_ben_grimm.sql',
        ),
        migration1758570688: Migration1758570688_AddLocalLibraries,
        migration1758732083_FixLocalLibraryPath:
          Migration1758732083_FixLocalLibraryPath,
        migration1758903045_FixLocalLibraryPathAgain:
          Migration1758903045_FixLocalLibraryPathAgain,
        migration1759170884_AddArtworkAndMore:
          Migration1759170884_AddArtworkAndMore,
        migration1759518565_AddProgramSubtitles:
          Migration1759518565_AddProgramSubtitles,
        migration1760129429_AddProgramGroupingSourceType:
          Migration1760129429_AddProgramGroupingSourceType,
        migration1760213210_AddMoreProgramGroupingFields:
          Migration1760213210_AddMoreProgramGroupingFields,
        migration1760455673_UpdateForeignKeyCasacades:
          Migration1760455673_UpdateForeignKeyCasacades,
        migration1761309919_AddSmartCollections: makeMigrationFromSqlFile(
          './sql/0021_stormy_victor_mancha.sql',
        ),
        migration1762205138_AddCredits: Migration1762205138_AddCredits,
        migration1762205207_ArtworkCachePathNullable:
          Migration1762205207_ArtworkCachePathNullable,
        migration1763585155_AddProgramForeignKeys:
          Migration1763585155_AddProgramForeignKeys,
        migration1763673215_MoreProgramForeignKeys:
          Migration1763673215_MoreProgramForeignKeys,
        migration1763749592_AddProgramState:
          Migration1763749592_AddProgramState,
        migration1764022266_AddCreditGroupingIndex:
          Migration1764022266_AddCreditGroupingIndex,
        migration1764022464_AddArtworkIndexes:
          Migration1764022464_AddArtworkIndexes,
        migration1764695284_AddProgramGroupingMetadata:
          makeMigrationFromSqlFile('./sql/0029_hard_arachne.sql'),
        migration1764710105_AddGenreAndStudios: makeMigrationFromSqlFile(
          './sql/0030_redundant_glorian.sql',
        ),
        migration1764773318: makeMigrationFromSqlFile(
          './sql/0031_bitter_dormammu.sql',
        ),
        // Add program grouping state,
        migration1764870206: makeMigrationFromSqlFile(
          './sql/0032_vengeful_network.sql',
        ),
        migration1767300603: Migration1767300603_AddExternalCollections,
        migration1767374284: makeMigrationFromSqlFile(
          './sql/0036_smooth_vanisher.sql',
        ),
        migration1768825617: makeMigrationFromSqlFile(
          './sql/0037_orange_bromley.sql',
        ),
        migration1768876318: makeMigrationFromSqlFile(
          './sql/0038_boring_maginty.sql',
        ),
        migration1769099084: makeMigrationFromSqlFile(
          './sql/0039_famous_bloodscream.sql',
        ),
        migration1769361518: makeMigrationFromSqlFile(
          './sql/0040_daffy_bishop.sql',
          true,
        ),
        migration1770236998: makeMigrationFromSqlFile(
          './sql/0041_easy_firebird.sql',
        ),
        migration1771271020: Migration1771271020_FixCustomShowContentKey,
        migration1773603770: makeMigrationFromSqlFile(
          './sql/0042_supreme_medusa.sql',
        ),
        migration1775060606: makeMigrationFromSqlFile(
          './sql/0043_common_zzzax.sql',
        ),
        migration1777908252: makeMigrationFromSqlFile(
          './sql/0044_useful_groot.sql',
        ),
        migration1779655043: makeMigrationFromSqlFile(
          './sql/0045_lean_violations.sql',
        ),
        migration1782772646: makeMigrationFromSqlFile(
          './sql/0046_melted_captain_flint.sql',
        ),
        migration1789851695: makeMigrationFromSqlFile(
          './sql/0047_eac3_audio_format_constraint.sql',
        ),
        migration1790033149: makeMigrationFromSqlFile(
          './sql/0048_old_firestar.sql',
        ),
        migration1790034899: makeMigrationFromSqlFile(
          './sql/0049_slim_toad_men.sql',
        ),
        migration1790035117: makeMigrationFromSqlFile(
          './sql/0050_whole_molly_hayes.sql',
        ),
        migration1790105123: makeMigrationFromSqlFile(
          './sql/0051_striped_marvel_apes.sql',
        ),
        migration1790271998: makeMigrationFromSqlFile(
          './sql/0052_colorful_ken_ellis.sql',
        ),
        migration1791321608: makeMigrationFromSqlFile(
          './sql/0053_real_raza.sql',
        ),
        migration1792324263: makeMigrationFromSqlFile(
          './sql/0054_unknown_exodus.sql',
        ),
        migration1793564678: makeMigrationFromSqlFile(
          './sql/0055_outstanding_maelstrom.sql',
        ),
        migration1795387942: makeMigrationFromSqlFile(
          './sql/0056_silent_glorian.sql',
        ),
        migration1796564541: makeMigrationFromSqlFile(
          './sql/0057_curvy_omega_sentinel.sql',
        ),
        migration1796705858: {
          ...makeMigrationFromSqlFile('./sql/0058_chubby_drax.sql'),
          noTransaction: true,
        },
        migration1796845040: makeMigrationFromSqlFile(
          './sql/0059_complete_oracle.sql',
        ),
        migration1797172446: makeMigrationFromSqlFile(
          './sql/0060_next_christian_walker.sql',
        ),
        migration1797462471: {
          ...makeMigrationFromSqlFile('./sql/0061_safe_black_bird.sql'),
          noTransaction: true,
        },
        migration1797524579: makeMigrationFromSqlFile(
          './sql/0062_abnormal_tomas.sql',
        ),
        migration1797537407: makeMigrationFromSqlFile(
          './sql/0063_offline_clip_without_fallback_to_pic.sql',
        ),
        migration1797713550: {
          ...makeMigrationFromSqlFile('./sql/0064_lyrical_layla_miller.sql'),
          noTransaction: true,
        },
        migration1797896279: makeMigrationFromSqlFile(
          './sql/0065_nebulous_reavers.sql',
        ),
        migration1798140686: {
          ...makeMigrationFromSqlFile(
            './sql/0066_unified_collections.sql',
            true,
          ),
          noTransaction: true,
        },
      } satisfies Record<string, TunarrDatabaseMigration>,
      wrapWithTransaction,
    );
  }
}

function wrapWithTransaction(
  m: TunarrDatabaseMigration,
): TunarrDatabaseMigration {
  return (
    match(m)
      .returnType<TunarrDatabaseMigration>()
      // Kysely only migrations can never run in transactions because they
      // have no synchronous option
      .with({ kyselyOnly: true }, (m) => m)
      .with({ kyselyOnly: false, noTransaction: true }, (m) => m)
      .with(
        { kyselyOnly: false },
        (m) =>
          ({
            ...m,
            upDrizzle(db) {
              return db.transaction((tx) => {
                return m.upDrizzle(tx);
              });
            },
          }) satisfies TunarrDatabaseMigrationWithDrizzle,
      )
      .exhaustive()
  );
}

type BaseTunarrDatabaseMigration = Migration & {
  fullCopy?: boolean;
  noTransaction?: boolean;
  kyselyOnly: boolean;
};

export type TunarrDatabaseMigrationWithDrizzle = BaseTunarrDatabaseMigration & {
  kyselyOnly: false;
  upDrizzle: (db: BaseDrizzleDBAccess) => void;
};

export type TunarrDatabaseMigrationLegacy = BaseTunarrDatabaseMigration & {
  kyselyOnly: true;
  upDrizzle?: never;
};

export type TunarrDatabaseMigration =
  | TunarrDatabaseMigrationWithDrizzle
  | TunarrDatabaseMigrationLegacy;
