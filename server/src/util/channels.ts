/**
 * Generates a short but unique ID for this channel
 * in addition to the number. This helps differentiate channels
 * for some players whose guides can get confused.
 */
export function formatChannelNumber(channel: {
  number: number;
  subNumber?: number | null;
}): string {
  return channel.subNumber === null || channel.subNumber === undefined
    ? `${channel.number}`
    : `${channel.number}.${channel.subNumber}`;
}

const DottedChannelNumber = /^(\d+)(?:\.(\d+))?$/;

/**
 * Parses a display number ("5" or "5.1") back into its two parts. A trailing
 * ".0" is rejected because subchannel 0 does not exist.
 */
export function parseChannelNumber(
  value: string,
): { number: number; subNumber: number | null } | undefined {
  const match = DottedChannelNumber.exec(value.trim());
  if (!match) {
    return;
  }
  const subNumber = match[2] === undefined ? null : Number(match[2]);
  if (subNumber !== null && subNumber < 1) {
    return;
  }
  return { number: Number(match[1]), subNumber };
}

export function getChannelId(
  channelNum: number,
  subNumber?: number | null,
): string {
  let num = channelNum;
  let id = 0;
  while (num !== 0) {
    id += (num % 10) + 48;
    num = Math.floor(num / 10);
  }

  // Plain channels keep their historical id so existing guide mappings
  // survive the upgrade; subchannels get an extra segment, which cannot
  // collide with a plain channel's id.
  return subNumber === null || subNumber === undefined
    ? `C${channelNum}.${id}.tunarr.com`
    : `C${channelNum}.${subNumber}.${id}.tunarr.com`;
}
