import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { ProgramOrFolder } from '@tunarr/types';

/**
 * Translatable display names for program and folder types. Use these instead
 * of interpolating the raw `type` value into a message, which leaves an English
 * word inside the translated sentence.
 */
export const ProgramTypeLabels = {
  movie: msg`Movie`,
  episode: msg`Episode`,
  track: msg`Track`,
  music_video: msg`Music Video`,
  other_video: msg`Other Video`,
  remote_stream: msg`Remote Stream`,
  show: msg`Show`,
  season: msg`Season`,
  album: msg`Album`,
  artist: msg`Artist`,
  folder: msg`Folder`,
  collection: msg`Collection`,
  playlist: msg`Playlist`,
  remote_stream: msg`Remote Stream`,
} satisfies Record<ProgramOrFolder['type'], MessageDescriptor>;
