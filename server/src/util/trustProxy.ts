import z from 'zod';

export type TrustProxySetting = string | string[] | number | boolean;

const trustProxySchema = z.stringbool().or(z.coerce.number()).or(z.string());

/**
 * Parses the --trust_proxy argument or TUNARR_SERVER_TRUST_PROXY.
 *
 * An unset value arrives as null. Return it as unset, because
 * z.coerce.number() would turn null or '' into 0, which reads as a hop count.
 */
export function parseTrustProxyArg(
  arg: unknown,
): TrustProxySetting | undefined {
  if (arg === null || arg === undefined || arg === '') {
    return;
  }
  return trustProxySchema.parse(arg);
}

/**
 * Converts the user's trust proxy setting into a value Fastify accepts.
 *
 * Fastify no longer honors a hop count, because a hop count cannot verify the
 * connecting peer and lets any client spoof X-Forwarded-* headers. Fastify
 * treats a number as "trust no proxy", so this does the same.
 */
export function toFastifyTrustProxy(
  setting: TrustProxySetting | undefined,
): string | string[] | boolean | undefined {
  if (typeof setting === 'number') {
    return false;
  }
  return setting;
}
