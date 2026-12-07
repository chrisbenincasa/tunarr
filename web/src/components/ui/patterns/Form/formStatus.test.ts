import { describe, expect, test } from 'vitest';
import { changedPaths, summarizeForm } from './formStatus.ts';

describe('changedPaths', () => {
  test('lists nested leaves that differ', () => {
    expect(
      changedPaths(
        { server: { url: 'b', port: 8000 }, logging: { level: 'debug' } },
        { server: { url: 'a', port: 8000 }, logging: { level: 'info' } },
      ),
    ).toEqual(['server.url', 'logging.level']);
  });

  test('returns nothing when an edit is undone', () => {
    expect(changedPaths({ a: { b: 1 } }, { a: { b: 1 } })).toEqual([]);
  });

  test('counts a changed array as one change', () => {
    expect(changedPaths({ ids: [1, 2, 3] }, { ids: [1, 3] })).toEqual(['ids']);
  });

  test('counts an object that appears or disappears as one change', () => {
    expect(changedPaths({ a: { b: 1 } }, { a: undefined })).toEqual(['a']);
  });
});

describe('summarizeForm', () => {
  const sections = [
    { id: 'server', fields: ['server'] },
    { id: 'logging', fields: ['logging', 'extra.level'] },
    { id: 'backups', fields: ['backups'] },
  ] as const;

  test('counts changes and errors per section', () => {
    const status = summarizeForm(
      sections,
      ['server.url', 'logging.level', 'extra.level', 'other'],
      ['server.url'],
    );

    expect(status.changes).toBe(4);
    expect(status.errors).toBe(1);
    expect(status.changedSections).toBe(2);
    expect(status.sections.server).toEqual({ changes: 1, errors: 1 });
    expect(status.sections.logging).toEqual({ changes: 2, errors: 0 });
    expect(status.sections.backups).toEqual({ changes: 0, errors: 0 });
  });

  test('reports whether a field or a group of fields changed', () => {
    const status = summarizeForm(sections, ['logging.roll.unit'], []);

    expect(status.isChanged('logging.roll')).toBe(true);
    expect(status.isChanged('logging.roll.unit')).toBe(true);
    expect(status.isChanged('logging.level')).toBe(false);
  });

  test('matches a prefix only at a path boundary', () => {
    const status = summarizeForm(
      [{ id: 'a', fields: ['server'] }],
      ['serverName', 'server[0].url'],
      [],
    );

    expect(status.sections.a.changes).toBe(1);
  });
});
