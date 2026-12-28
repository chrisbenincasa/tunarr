import { inject, injectable } from 'inversify';
import { isNil, isString } from 'lodash-es';
import type { MarkRequired } from 'ts-essentials';
import { KEYS } from '../../types/inject.ts';
import { parseChannelNumber } from '../../util/channels.ts';
import type { Maybe } from '../../types/util.ts';
import type { ChannelOrm } from '../schema/Channel.ts';
import type { ChannelOrmWithRelations } from '../schema/derivedTypes.ts';
import type { DrizzleDBAccess } from '../schema/index.ts';

@injectable()
export class ChannelReadOpsRepository {
  constructor(@inject(KEYS.DrizzleDB) private db: DrizzleDBAccess) {}

  async channelExists(channelId: string): Promise<boolean> {
    const channel = await this.db.query.channels.findFirst({
      where: (fields, { eq }) => eq(fields.uuid, channelId),
      columns: {
        uuid: true,
      },
    });
    return !isNil(channel);
  }

  getChannelOrm(
    id: string | number,
  ): Promise<
    Maybe<
      MarkRequired<ChannelOrmWithRelations, 'transcodeConfig' | 'fillerShows'>
    >
  > {
    return this.db.query.channels
      .findFirst({
        where: (channel, { and, eq, isNull }) =>
          isString(id)
            ? (() => {
                const parsed = parseChannelNumber(id);
                if (!parsed) {
                  return eq(channel.uuid, id);
                }
                return and(
                  eq(channel.number, parsed.number),
                  parsed.subNumber === null
                    ? isNull(channel.subNumber)
                    : eq(channel.subNumber, parsed.subNumber),
                );
              })()
            : and(eq(channel.number, id), isNull(channel.subNumber)),
        with: {
          transcodeConfig: true,
          channelFillerShow: {
            with: {
              filler: true,
            },
          },
        },
      })
      .then((maybeChannel) => {
        if (!maybeChannel) {
          return;
        }

        return {
          ...maybeChannel,
          fillerShows: maybeChannel.channelFillerShow.map((show) => ({
            channelUuid: maybeChannel.uuid,
            cooldown: show.cooldown,
            fillerShowUuid: show.fillerShowUuid,
            weight: show.weight,
          })),
        } satisfies MarkRequired<
          ChannelOrmWithRelations,
          'transcodeConfig' | 'fillerShows'
        >;
      });
  }

  getChannel(id: string | number): Promise<Maybe<ChannelOrmWithRelations>>;
  getChannel(
    id: string | number,
    includeFiller: true,
  ): Promise<Maybe<MarkRequired<ChannelOrmWithRelations, 'fillerShows'>>>;
  async getChannel(
    id: string | number,
    includeFiller: boolean = false,
  ): Promise<Maybe<ChannelOrmWithRelations>> {
    return await this.db.query.channels.findFirst({
      where: (fields, { and, eq, isNull }) =>
        isString(id)
          ? (() => {
              const parsed = parseChannelNumber(id);
              if (!parsed) {
                return eq(fields.uuid, id);
              }
              return and(
                eq(fields.number, parsed.number),
                parsed.subNumber === null
                  ? isNull(fields.subNumber)
                  : eq(fields.subNumber, parsed.subNumber),
              );
            })()
          : and(eq(fields.number, id), isNull(fields.subNumber)),
      with: {
        channelFillerShow: includeFiller ? true : undefined,
        transcodeConfig: true,
      },
    });
  }

  getChannelByNumber(
    number: number,
    subNumber: number | null = null,
  ): Promise<Maybe<ChannelOrm>> {
    return this.db.query.channels
      .findFirst({
        where: (fields, { and, eq, isNull }) =>
          and(
            eq(fields.number, number),
            subNumber === null
              ? isNull(fields.subNumber)
              : eq(fields.subNumber, subNumber),
          ),
      })
      .execute();
  }

  async getChannelByDisplayNumber(
    value: string,
  ): Promise<Maybe<ChannelOrm>> {
    const parsed = parseChannelNumber(value);
    if (!parsed) {
      return;
    }
    return this.getChannelByNumber(parsed.number, parsed.subNumber);
  }

  getAllChannels(): Promise<ChannelOrm[]> {
    return this.db.query.channels
      .findMany({
        orderBy: (fields, { asc }) => [asc(fields.number), asc(fields.subNumber)],
      })
      .execute();
  }
}
