import { defaultXmlTvSettings, type SettingsDB } from '@/db/SettingsDB.js';
import type { GlobalOptions } from '@/globals.js';
import { resolveXmlTvOutputPath } from '@/services/xmltvOutputPath.js';
import type { ChannelOrm } from '@/db/schema/Channel.js';
import { KEYS } from '@/types/inject.js';
import { getChannelId } from '@/util/channels.js';
import { resolveIconUrl } from '@/util/iconUtil.js';
import {
  firstDefined,
  groupByFunc,
  isNodeError,
  isNonEmptyString,
} from '@/util/index.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import type { Xmltv } from '@iptv/xmltv';
import {
  writeXmltv,
  type XmltvChannel,
  type XmltvCreditImage,
  type XmltvPerson,
  type XmltvProgramme,
} from '@iptv/xmltv';
import { Mutex } from 'async-mutex';
import { inject, injectable } from 'inversify';
import throttle from '@/util/throttle.js';
import { chunk, compact, escape, flatMap, isNil, map, round } from 'lodash-es';
import {
  constants as fsConstants,
  createReadStream,
  createWriteStream,
} from 'node:fs';
import {
  access,
  chmod,
  lstat,
  readlink,
  realpath,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { type ArtworkType } from '../db/schema/Artwork.ts';
import type { ProgramWithRelationsOrm } from '../db/schema/derivedTypes.ts';
import type { MaterializedGuideItem } from '../types/guide.ts';
import { parseAirDate } from '../util/airDate.ts';
import { loggingDef } from '../util/logging/loggingDef.ts';

const lock = new Mutex();

// Batch cost grows with credits per programme. At 100, the perf seed with
// credit images on keeps every slice under 25ms; at 250 slices reached 50ms.
const SerializeBatchSize = 100;

const TvOpen = '<tv>';
const TvClose = '</tv>';

/**
 * The fields `ArtworkService` needs to build a remote artwork URL for an item
 * that has no stored `artwork` row. Both `Program` and `ProgramGrouping` carry
 * them, so a program, its show and its album are all checked the same way.
 */
type ArtworkSourceRef = {
  sourceType?: string | null;
  externalKey?: string | null;
  mediaSourceId?: string | null;
};

// The source types `buildArtworkSourcePath` knows how to build a URL for.
// Anything else (`local`, or a source type added later) derives to nothing.
const DERIVABLE_SOURCE_TYPES: readonly string[] = ['plex', 'jellyfin', 'emby'];

/**
 * Mirrors the guard in `ArtworkService.deriveArtworkFromSource`. If these are
 * present the endpoint can build the URL, so emitting one here is safe; if they
 * are not, the endpoint would 404 and dropping the <icon> is honest.
 */
function isDerivableArtworkSource(
  source: ArtworkSourceRef | null | undefined,
): boolean {
  return (
    !isNil(source) &&
    isNonEmptyString(source.sourceType) &&
    DERIVABLE_SOURCE_TYPES.includes(source.sourceType) &&
    isNonEmptyString(source.externalKey) &&
    isNonEmptyString(source.mediaSourceId)
  );
}

const RENAME_FALLBACK_CODES = new Set(['EBUSY', 'EXDEV', 'EPERM', 'EACCES']);

const ISO_CALENDAR_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s]00:00:00(?:\.0+)?(?:Z|[+-]\d{2}:?\d{2})?$)/i;

const HAS_TIMEZONE_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Formats a program's `originalAirDate` as `YYYYMMDD` for XMLTV `<date>`.
 *
 * `ProgramMinter` stores `originalAirDate` via `dayjs(releaseDate).format()` in
 * the scanning server's local timezone, which yields two distinct shapes:
 * - Bare dates (Plex `originallyAvailableAt`, local NFOs) are parsed at local
 *   midnight and stored as `YYYY-MM-DDT00:00:00±HH:MM`. Extracting the leading
 *   calendar date preserves the intended day for positive offsets (where UTC
 *   would shift back by a day).
 * - UTC midnight timestamps (Jellyfin/Emby `PremiereDate`, e.g.
 *   `2020-05-04T00:00:00Z`) are shifted into the server's local timezone (e.g.
 *   `2020-05-03T20:00:00-04:00` west of UTC). When an explicit timezone offset
 *   is present at a non-midnight local time, formatting in UTC recovers the
 *   original calendar date.
 */
function formatXmlTvAirDate(
  originalAirDate: string | null | undefined,
): string | undefined {
  if (!isNonEmptyString(originalAirDate)) {
    return;
  }

  const trimmed = originalAirDate.trim();
  const airDate = parseAirDate(trimmed);
  if (!airDate) {
    return;
  }

  const match = ISO_CALENDAR_DATE.exec(trimmed);
  if (match) {
    const [, year, month, day] = match;
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      check.getUTCFullYear() === y &&
      check.getUTCMonth() + 1 === m &&
      check.getUTCDate() === d
    ) {
      return `${year}${month}${day}`;
    }
  }

  if (HAS_TIMEZONE_OFFSET.test(trimmed)) {
    return airDate.utc().format('YYYYMMDD');
  }

  return airDate.format('YYYYMMDD');
}

/**
 * Resolves `outputPath` to the concrete file path to replace. When `outputPath`
 * is a symlink, returns its resolved target so atomic `rename` replaces the
 * target's inode without overwriting the symlink itself.
 */
async function resolveAtomicTargetPath(outputPath: string): Promise<string> {
  const linkStat = await lstat(outputPath).catch((err: unknown) => {
    if (isNodeError(err) && err.code === 'ENOENT') {
      return undefined;
    }
    throw err;
  });

  if (!linkStat?.isSymbolicLink()) {
    return outputPath;
  }

  try {
    return await realpath(outputPath);
  } catch (err) {
    if (isNodeError(err) && err.code === 'ENOENT') {
      // Dangling symlink: resolve relative to the symlink's directory so the
      // target is created in place and the symlink stays intact.
      const linkTarget = await readlink(outputPath);
      return path.resolve(path.dirname(outputPath), linkTarget);
    }
    throw err;
  }
}

/**
 * Streams each chunk to a scratch file beside the resolved target, then
 * atomically renames it over the target so concurrent readers (such as
 * `GET /api/xmltv.xml`) never see a truncated or spliced file on the same
 * inode — including when `outputPath` is a symlink.
 *
 * When `outputPath` is a symlink whose target lives in a non-writable
 * directory, stages the scratch file beside `outputPath` and copies into the
 * target instead. Similarly, when `rename` cannot replace the file in place
 * (for example, a Docker single-file bind mount returning `EBUSY` or a
 * cross-device `EXDEV`), falls back to a userspace stream copy without
 * `copy_file_range(2)`. Note that these in-place fallback paths truncate the
 * destination inode while copying, because the OS cannot atomically swap the
 * directory entry in those configurations.
 */
export async function writeChunksAtomically(
  outputPath: string,
  chunks: AsyncIterable<string>,
  renameFile: (oldPath: string, newPath: string) => Promise<void> = rename,
) {
  const targetPath = await resolveAtomicTargetPath(outputPath);
  const canStageBesideTarget =
    targetPath === outputPath ||
    (await access(path.dirname(targetPath), fsConstants.W_OK).then(
      () => true,
      () => false,
    ));

  // A fixed name, so a write after a crash overwrites the leftover file. The
  // module lock keeps writes from overlapping.
  const tempPath = canStageBesideTarget
    ? `${targetPath}.tmp`
    : `${outputPath}.tmp`;
  try {
    await pipeline(
      Readable.from(chunks),
      createWriteStream(tempPath, { encoding: 'utf8' }),
    );

    if (!canStageBesideTarget) {
      await pipeline(createReadStream(tempPath), createWriteStream(targetPath));
      return;
    }

    const existingStat = await stat(targetPath).catch((err: unknown) => {
      if (isNodeError(err) && err.code === 'ENOENT') {
        return undefined;
      }
      throw err;
    });

    if (existingStat) {
      await chmod(tempPath, existingStat.mode & 0o777).catch(() => {});
    }

    try {
      await renameFile(tempPath, targetPath);
    } catch (err) {
      if (
        isNodeError(err) &&
        isNonEmptyString(err.code) &&
        RENAME_FALLBACK_CODES.has(err.code)
      ) {
        await pipeline(
          createReadStream(tempPath),
          createWriteStream(targetPath),
        );
        return;
      }
      throw err;
    }
  } finally {
    await rm(tempPath, { force: true });
  }
}

export type MaterializedChannelPrograms = {
  channel: ChannelOrm;
  programs: MaterializedGuideItem[];
};

@injectable()
@loggingDef({ category: 'scheduling' })
export class XmlTvWriter {
  private logger = LoggerFactory.child({
    caller: import.meta,
    className: this.constructor.name,
  });

  constructor(
    @inject(KEYS.SettingsDB) private settingsDB: SettingsDB,
    @inject(KEYS.GlobalOptions) private globalOptions: GlobalOptions,
  ) {}

  /**
   * Where the XMLTV file is written, and where the XMLTV route reads it.
   * Falls back to the default path while the configured one is not writable.
   */
  async resolveOutputPath(): Promise<string> {
    return await resolveXmlTvOutputPath(
      this.settingsDB.xmlTvSettings().outputPath,
      defaultXmlTvSettings(this.globalOptions.databaseDirectory).outputPath,
    );
  }

  async write(channels: MaterializedChannelPrograms[]) {
    const start = performance.now();
    return await lock.runExclusive(async () => {
      return await this.writeInternal(channels).finally(() => {
        const end = performance.now();
        this.logger.debug(
          `Generated and wrote xmltv file in ${round(end - start, 3)}ms`,
        );
      });
    });
  }

  private async writeInternal(channels: MaterializedChannelPrograms[]) {
    const configuredPath = this.settingsDB.xmlTvSettings().outputPath;
    const outputPath = await this.resolveOutputPath();
    if (outputPath !== configuredPath) {
      this.logger.warn(
        'Cannot write XMLTV file at %s. Writing to %s instead.',
        configuredPath,
        outputPath,
      );
    }

    return await writeChunksAtomically(
      outputPath,
      this.serializeChunks(channels),
    );
  }

  async serialize(channels: MaterializedChannelPrograms[]): Promise<string> {
    const parts: string[] = [];
    for await (const part of this.serializeChunks(channels)) {
      parts.push(part);
    }
    return parts.join('');
  }

  /**
   * Yields the same document as `writeXmltv(generateXmltv(channels))` in
   * pieces, yielding to the event loop between batches of programmes.
   *
   * A full guide is thousands of programmes, and building and serializing
   * them in one call blocks every other request, HLS segments included, for
   * hundreds of milliseconds. Each batch serializes as its own document, and
   * its programmes are spliced between the shared header and `</tv>`.
   */
  async *serializeChunks(
    channels: MaterializedChannelPrograms[],
  ): AsyncGenerator<string> {
    const header = writeXmltv(
      this.generateXmltv(channels.map((c) => ({ ...c, programs: [] }))),
    );
    if (!header.endsWith(TvClose)) {
      throw new Error('Unexpected XMLTV header shape from @iptv/xmltv');
    }

    yield header.slice(0, -TvClose.length);
    for (const { channel, programs } of channels) {
      const xmlChannelId = getChannelId(channel.number);
      for (const batch of chunk(programs, SerializeBatchSize)) {
        await throttle();
        const body = writeXmltv({
          programmes: batch.map((p) => this.makeXmlTvProgram(p, xmlChannelId)),
        });

        // The declaration and DOCTYPE before <tv> come and go with the content,
        // so cut at <tv> itself. Batch documents carry no <tv> attributes.
        const open = body.indexOf(TvOpen);
        if (open === -1 || !body.endsWith(TvClose)) {
          throw new Error('Unexpected XMLTV batch shape from @iptv/xmltv');
        }
        yield body.slice(open + TvOpen.length, -TvClose.length);
      }
    }
    yield TvClose;
  }

  generateXmltv(channels: MaterializedChannelPrograms[]) {
    const xmlChannelIdById = groupByFunc(
      channels,
      ({ channel }) => channel.uuid,
      ({ channel }) => getChannelId(channel.number),
    );
    return {
      generatorInfoName: 'tunarr',
      generatorInfoUrl: 'https://tunarr.com',
      sourceInfoName: 'tunarr',
      sourceInfoUrl: `{{host}}/web`,
      sourceDataUrl: `{{host}}/api/xmltv.xml`,
      date: new Date(),
      channels: map(channels, ({ channel }) =>
        this.makeXmlTvChannel(channel, xmlChannelIdById[channel.uuid]!),
      ),
      programmes: flatMap(channels, ({ channel, programs }) =>
        map(programs, (p) =>
          this.makeXmlTvProgram(p, xmlChannelIdById[channel.uuid]!),
        ),
      ),
    } satisfies Xmltv;
  }

  private makeXmlTvChannel(
    channel: ChannelOrm,
    xmlChannelId: string,
  ): XmltvChannel {
    const partial: XmltvChannel = {
      id: xmlChannelId,
      displayName: [
        {
          _value: `${channel.number} ${escape(channel.name)}`,
        },
        {
          _value: `${channel.number}`,
        },
        {
          _value: escape(channel.name),
        },
      ],
    };

    const iconSrc = resolveIconUrl(channel.icon, '{{host}}/images/tunarr.png');
    if (iconSrc) {
      partial.icon = [
        {
          src: escape(iconSrc),
          width:
            channel.icon?.width && channel.icon.width > 0
              ? channel.icon.width
              : 250,
        },
      ];
    }

    return partial;
  }

  private makeXmlTvProgram(
    guideItem: MaterializedGuideItem,
    xmlChannelId: string,
  ): XmltvProgramme {
    let title: string | undefined;
    switch (guideItem.programming.type) {
      case 'program': {
        const program = guideItem.programming.program;
        switch (program.type) {
          case 'movie':
          case 'music_video':
          case 'other_video':
          case 'remote_stream':
            title = guideItem.title ?? program.title;
            break;
          case 'episode':
            title = program.show?.title ?? program.showTitle ?? program.title;
            break;
          case 'track':
            title = program.album?.title ?? program.artistName ?? program.title;
            break;
        }
        break;
      }
      case 'flex':
        title = guideItem.title;
        break;
      case 'redirect':
        title = `Redirect to Channel ${guideItem.programming.channelNumber}`;
        break;
    }

    let subTitle: string | undefined;
    if (guideItem.programming.type === 'program') {
      const program = guideItem.programming.program;
      switch (program.type) {
        case 'episode':
          subTitle = program.title === title ? undefined : program.title;
          break;
        case 'track':
          subTitle = `${program.album?.title ? `${program.album.title} - ` : ''}${program.title}`;
          break;
        case 'movie':
        case 'music_video':
        case 'other_video':
        case 'remote_stream':
          break;
      }
    }

    // @iptv/xmltv emits children in property insertion order. Keep direct
    // program children in DTD order: icon before episode-num, image last.
    //
    // Every programme gets <previously-shown/>. Tunarr replays existing media,
    // and without the tag some guide clients mark airings as new.
    const partial: XmltvProgramme = {
      start: new Date(guideItem.start),
      stop: new Date(guideItem.stop),
      title: [{ _value: escape(title) }],
      channel: xmlChannelId,
    };

    if (subTitle) {
      partial.subTitle = [{ _value: escape(subTitle) }];
    }

    if (guideItem.programming.type === 'program') {
      const program = guideItem.programming.program;
      if (program.type !== 'movie' && title !== guideItem.title) {
        partial.subTitle ??= [
          {
            _value: escape(guideItem.title),
          },
        ];
      }

      const desc = compact([program.summary, program.plot]).find(
        isNonEmptyString,
      );

      if (desc) {
        partial.desc ??= [
          {
            _value: escape(desc),
          },
        ];
      }

      const credits = program.credits?.length
        ? program.credits
        : program.show?.credits;

      for (const credit of credits ?? []) {
        partial.credits ??= {};
        let xmlCreditList: XmltvPerson[] | undefined;
        switch (credit.type) {
          case 'cast':
            xmlCreditList = partial.credits.actor ??= [];
            break;
          case 'director':
            xmlCreditList = partial.credits.director ??= [];
            break;
          case 'writer':
            xmlCreditList = partial.credits.writer ??= [];
            break;
          case 'producer':
            xmlCreditList = partial.credits.producer ??= [];
            break;
        }

        xmlCreditList.push({
          _value: escape(credit.name),
          ...(credit.role?.length && { role: escape(credit.role) }),
          ...(this.settingsDB.featureFlags().xmltvCreditImagesEnabled &&
            credit.artwork?.length && {
              image: credit.artwork.map(
                (a) =>
                  ({
                    _value: `{{host}}/api/credits/${credit.uuid}/artwork/${a.artworkType}`,
                    type: 'person',
                  }) as XmltvCreditImage,
              ),
            }),
        });
      }

      const airDate = formatXmlTvAirDate(program.originalAirDate);
      if (airDate) {
        // @iptv/xmltv types `date` as Date and unconditionally serializes Date
        // values as `YYYYMMDDHHmmss +0000`, which Plex ignores (even though the
        // XMLTV DTD allows full timestamps). Passing `{ _value }` uses the
        // library's element branch to emit `<date>YYYYMMDD</date>` in DTD order.
        partial.date ??= { _value: airDate } as unknown as Date;
      }

      const genres = [
        ...(program.genres ?? []),
        ...(program.show?.genres ?? []),
      ];
      const uniqueCategories: Set<string> = new Set();
      for (const { genre } of genres ?? []) {
        uniqueCategories.add(genre.name);
      }

      partial.category = Array.from(uniqueCategories).map((c) => ({
        _value: escape(c),
      }));

      const tags = [...(program.tags ?? []), ...(program.show?.tags ?? [])];
      const uniqueKeywords: Set<string> = new Set();
      for (const { tag } of tags ?? []) {
        uniqueKeywords.add(tag.tag);
      }
      partial.keyword = Array.from(uniqueKeywords).map((k) => ({
        _value: escape(k),
      }));

      if (program.duration > 0) {
        // length only supports seconds minutes or hours so convert duration from ms to seconds
        partial.length = { _value: program.duration * 0.001, units: 'seconds' };
      }

      const useShowPoster =
        this.settingsDB.xmlTvSettings().useShowPoster ?? false;
      const url = XmlTvWriter.resolveArtworkUrl(program, {
        useShowPoster,
      });

      if (url) {
        partial.icon = [{ src: url }];
      }

      let seasonNumber: number | null | undefined = null;
      let episodeNumber: number | null | undefined = null;
      switch (program.type) {
        case 'episode':
          seasonNumber = program.season?.index ?? program.seasonNumber;
          episodeNumber = program.episode;
          break;
        case 'track':
          seasonNumber = program.album?.index;
          episodeNumber = program.episode;
          break;
        case 'movie':
        case 'music_video':
        case 'other_video':
        case 'remote_stream':
          break;
      }

      partial.episodeNum = [];
      if (!isNil(episodeNumber)) {
        const seasonString = isNil(seasonNumber)
          ? ''
          : `S${seasonNumber.toString().padStart(2, '0')}`;
        partial.episodeNum = [
          {
            system: 'onscreen',
            _value: `${seasonString}E${episodeNumber.toString().padStart(2, '0')}`,
          },
        ];
      }

      // xmltv_ns string is of the format SeasonIndex.EpisodeIndex.PartIndex/PartCount
      // where indexes are 0-based and each portion is optional if unknown
      // we don't have part information right now so we always omit it
      // we also omit the season number for season 0 as that is used for specials which don't have a valid representation in this format
      if (episodeNumber || seasonNumber) {
        partial.episodeNum.push({
          system: 'xmltv_ns',
          _value: `${seasonNumber ? seasonNumber - 1 : ''}.${episodeNumber ? episodeNumber - 1 : ''}.`,
        });
      }

      if (program.type === 'track') {
        partial.video = { present: false };
      }

      partial.previouslyShown = {};

      const rating = firstDefined(program.rating, program.show?.rating);
      if (rating) {
        partial.rating ??= [
          {
            system:
              program.type === 'movie'
                ? 'MPAA'
                : program.type === 'track'
                  ? 'RIAA'
                  : 'VCHIP',
            value: escape(rating),
          },
        ];
      }

      if (url) {
        partial.image = [{ _value: url, size: 3, type: 'poster' }];
      }
    } else {
      partial.previouslyShown = {};
    }

    return partial;
  }

  static resolveArtworkUrl(
    program: ProgramWithRelationsOrm,
    opts: { useShowPoster: boolean },
  ): string | undefined {
    type ArtworkCandidate = {
      id: string | null | undefined;
      artwork: { artworkType: ArtworkType | null }[] | undefined;
      types: ArtworkType[];
      // The item the id points at, so a candidate with no stored artwork row
      // can still be checked for a derivable one.
      source: ArtworkSourceRef | null | undefined;
    };

    const candidates: ArtworkCandidate[] = [];

    if (program.type === 'episode') {
      if (opts.useShowPoster) {
        candidates.push({
          id: program.show?.uuid ?? program.tvShowUuid,
          artwork: program.show?.artwork ?? undefined,
          types: ['poster'],
          source: program.show,
        });
      }
      candidates.push({
        id: program.uuid,
        artwork: program.artwork,
        types: ['poster', 'thumbnail'],
        source: program,
      });
    }

    if (program.type === 'track') {
      candidates.push({
        id: program.album?.uuid ?? program.albumUuid,
        artwork: program.album?.artwork ?? undefined,
        types: ['poster'],
        source: program.album,
      });
    }

    // Generic fallback: program's own poster, else its thumbnail. Local other
    // videos and music videos only ever store a thumbnail.
    candidates.push({
      id: program.uuid,
      artwork: program.artwork,
      types: ['poster', 'thumbnail'],
      source: program,
    });

    for (const candidate of candidates) {
      if (!candidate.id) continue;
      const art = candidate.artwork?.find(
        (a) => a.artworkType && candidate.types.includes(a.artworkType),
      );
      if (art?.artworkType) {
        return `{{host}}/api/programs/${candidate.id}/artwork/${art.artworkType}`;
      }
    }

    // Nothing stored yet. `BackfillProgramArtworkFixer` may not have reached
    // this item, and it never reaches one whose artwork was never scanned at
    // all. The artwork endpoint derives the remote URL from the item's own
    // media source on request, so emit the URL it can answer rather than
    // dropping the <icon> — the same precedence, one layer later.
    for (const candidate of candidates) {
      if (!candidate.id || !isDerivableArtworkSource(candidate.source)) {
        continue;
      }
      return `{{host}}/api/programs/${candidate.id}/artwork/poster`;
    }

    return undefined;
  }

  isWriting() {
    return lock.isLocked();
  }
}
