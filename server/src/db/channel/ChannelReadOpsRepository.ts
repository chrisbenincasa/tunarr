import { seq } from '@tunarr/shared/util';
import { inject, injectable } from 'inversify';
import { isNil, isString } from 'lodash-es';
import type { MarkRequired } from 'ts-essentials';
import { KEYS } from '../../types/inject.ts';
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
        where: (channel, { eq }) => {
          return isString(id) ? eq(channel.uuid, id) : eq(channel.number, id);
        },
        with: {
          transcodeConfig: true,
          channelFiller: {
            with: {
              collection: true,
              customShow: true,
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
          fillerShows: seq.collect(maybeChannel.channelFiller, (show) => {
            if (show.collectionUuid) {
              return {
                channelUuid: maybeChannel.uuid,
                cooldown: show.cooldown,
                fillerShowUuid: show.collectionUuid,
                sourceType: 'collection' as const,
                weight: show.weight,
              };
            }
            if (show.customShowUuid) {
              return {
                channelUuid: maybeChannel.uuid,
                cooldown: show.cooldown,
                fillerShowUuid: show.customShowUuid,
                sourceType: 'custom-show' as const,
                weight: show.weight,
              };
            }
            return;
          }),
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
    const result = await this.db.query.channels.findFirst({
      where: (fields, { eq }) =>
        isString(id) ? eq(fields.uuid, id) : eq(fields.number, id),
      with: {
        channelFiller: includeFiller ? true : undefined,
        transcodeConfig: true,
      },
    });
    if (!result) {
      return;
    }
    return {
      ...result,
      fillerShows: includeFiller
        ? seq.collect(result.channelFiller ?? [], (show) => {
            if (show.collectionUuid) {
              return {
                channelUuid: result.uuid,
                cooldown: show.cooldown,
                fillerShowUuid: show.collectionUuid,
                sourceType: 'collection' as const,
                weight: show.weight,
              };
            }
            if (show.customShowUuid) {
              return {
                channelUuid: result.uuid,
                cooldown: show.cooldown,
                fillerShowUuid: show.customShowUuid,
                sourceType: 'custom-show' as const,
                weight: show.weight,
              };
            }
            return;
          })
        : undefined,
    };
  }

  getAllChannels(): Promise<ChannelOrm[]> {
    return this.db.query.channels
      .findMany({
        orderBy: (fields, { asc }) => asc(fields.number),
      })
      .execute();
  }
}
