import { formatter } from '@lingui/format-po';
import { describe, expect, test } from 'vitest';

// PR CI never compiles the catalogs, so a bad merge only fails the release bundle.

const catalogs = import.meta.glob<string>('./*/messages.po', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const conflictMarker = /<<<<<<<|=======|>>>>>>>/;
const poFormatter = formatter({ lineNumbers: false });

function activeMessageIds(contents: string, filename: string): string[] {
  const locale = filename.split('/')[1] ?? null;
  return Object.entries(
    poFormatter.parse(contents, {
      locale,
      sourceLocale: 'en',
      filename,
    }),
  )
    .filter(([, message]) => !message.obsolete)
    .map(([id]) => id)
    .sort();
}

const englishCatalog = catalogs['./en/messages.po'];
if (!englishCatalog) {
  throw new Error('The English source catalog is missing.');
}
const englishMessageIds = activeMessageIds(englishCatalog, './en/messages.po');

describe('lingui catalogs', () => {
  test('every locale has a catalog', () => {
    expect(Object.keys(catalogs).sort()).toEqual([
      './en/messages.po',
      './es/messages.po',
      './fr/messages.po',
      './it/messages.po',
      './pseudo-LOCALE/messages.po',
      './zh-CN/messages.po',
    ]);
  });

  test.each(Object.entries(catalogs))(
    '%s has no merge conflict markers',
    (_path, contents) => {
      const marked = contents
        .split('\n')
        .filter((line) => conflictMarker.test(line));
      expect(marked).toEqual([]);
    },
  );

  test.each(
    Object.entries(catalogs).filter(([path]) => path !== './en/messages.po'),
  )('%s has the same active message IDs as English', (_path, contents) => {
    expect(activeMessageIds(contents, _path)).toEqual(englishMessageIds);
  });
});
