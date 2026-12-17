import { trimEnd } from 'lodash-es';

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return;
  }
}

/**
 * Whether two media source URIs point at the same server.
 *
 * Surrounding whitespace, a trailing slash, host case and an explicit default
 * port do not count as a change. The server uses this to decide when a URI
 * edit needs a new access token, and the web UI uses it to ask for one first.
 */
export function isSameMediaSourceUri(left: string, right: string): boolean {
  const trimmedLeft = trimEnd(left.trim(), '/');
  const trimmedRight = trimEnd(right.trim(), '/');
  const parsedLeft = parseUrl(trimmedLeft);
  const parsedRight = parseUrl(trimmedRight);
  if (!parsedLeft || !parsedRight) {
    return trimmedLeft === trimmedRight;
  }

  return (
    parsedLeft.protocol === parsedRight.protocol &&
    parsedLeft.hostname === parsedRight.hostname &&
    parsedLeft.port === parsedRight.port &&
    parsedLeft.username === parsedRight.username &&
    parsedLeft.password === parsedRight.password &&
    trimEnd(parsedLeft.pathname, '/') === trimEnd(parsedRight.pathname, '/') &&
    parsedLeft.search === parsedRight.search &&
    parsedLeft.hash === parsedRight.hash
  );
}
