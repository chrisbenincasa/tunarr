export type TrustProxySetting = string | string[] | number | boolean;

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
