import type { SystemSettings } from '@tunarr/types';
import { describe, expect, test } from 'vitest';
import {
  toFormValues,
  toUpdateRequest,
  validateGeneralSettings,
} from './generalSettingsForm.ts';

const FIFTY_MB = 50 * 1024 * 1024;

const settings = (overrides: Partial<SystemSettings> = {}): SystemSettings => ({
  server: { port: 8000, searchSettings: { snapshotIntervalHours: 4 } },
  logging: {
    logLevel: 'info',
    useEnvVarLevel: false,
    logsDirectory: '/logs',
    categoryLogLevel: { streaming: 'debug' },
    logRollConfig: {
      enabled: true,
      maxFileSizeBytes: FIFTY_MB,
      rolledFileLimit: 3,
      schedule: { type: 'every', increment: 1, unit: 'day', offsetMs: 0 },
    },
  },
  backup: {
    configurations: [
      {
        enabled: true,
        schedule: {
          type: 'every',
          increment: 2,
          unit: 'day',
          offsetMs: 3_600_000,
        },
        outputs: [
          {
            type: 'file',
            outputPath: '/backups',
            archiveFormat: 'tar',
            gzip: true,
            maxBackups: 5,
          },
        ],
      },
    ],
  },
  ...overrides,
});

describe('toFormValues', () => {
  test('flattens the settings into one group per tab', () => {
    const values = toFormValues(settings(), 'http://tunarr:8000');

    expect(values.server).toEqual({
      backendUri: 'http://tunarr:8000',
      port: 8000,
    });
    expect(values.logging.level).toBe('info');
    expect(values.logging.categories).toEqual({
      streaming: 'debug',
      scheduling: 'inherit',
    });
    expect(values.logging.roll).toMatchObject({
      onSchedule: true,
      increment: 1,
      onSize: true,
      maxFileSizeBytes: FIFTY_MB,
    });
    expect(values.backups).toEqual({
      enabled: true,
      outputPath: '/backups',
      maxBackups: 5,
      archiveFormat: 'targz',
      increment: 2,
      unit: 'day',
      offsetMs: 3_600_000,
    });
  });

  test('shows the environment option when the server reads LOG_LEVEL', () => {
    const base = settings();
    const values = toFormValues(
      settings({ logging: { ...base.logging, useEnvVarLevel: true } }),
      '',
    );
    expect(values.logging.level).toBe('env');
  });

  test('fills switched-off roll options with values to start from', () => {
    const base = settings();
    const values = toFormValues(
      settings({
        logging: {
          ...base.logging,
          logRollConfig: { enabled: true, rolledFileLimit: 3 },
        },
      }),
      '',
    );

    expect(values.logging.roll).toMatchObject({
      onSchedule: false,
      increment: 1,
      onSize: false,
      maxFileSizeBytes: FIFTY_MB,
    });
  });

  test('starts new backups at 3 AM daily, three kept, as .tar', () => {
    const values = toFormValues(
      settings({ backup: { configurations: [] } }),
      '',
    );
    expect(values.backups).toEqual({
      enabled: false,
      outputPath: '',
      maxBackups: 3,
      archiveFormat: 'tar',
      increment: 1,
      unit: 'day',
      offsetMs: 3 * 60 * 60 * 1000,
    });
  });
});

describe('toUpdateRequest', () => {
  test('leaves out a switched-off schedule and size', () => {
    const base = settings();
    const values = toFormValues(base, '');
    values.logging.roll.onSchedule = false;
    values.logging.roll.onSize = false;

    const req = toUpdateRequest(values, base);

    expect(req.logging?.logRollConfig).toEqual({
      enabled: true,
      rolledFileLimit: 3,
      maxFileSizeBytes: undefined,
      schedule: undefined,
    });
  });

  test('sends the environment option as useEnvVarLevel', () => {
    const base = settings();
    const values = toFormValues(base, '');
    values.logging.level = 'env';

    const req = toUpdateRequest(values, base);

    expect(req.logging?.logLevel).toBeUndefined();
    expect(req.logging?.useEnvVarLevel).toBe(true);
  });

  test('clears inherited category levels with null', () => {
    const base = settings();
    const values = toFormValues(base, '');
    values.logging.categories.streaming = 'inherit';

    expect(toUpdateRequest(values, base).logging?.categoryLogLevel).toEqual({
      streaming: null,
      scheduling: null,
    });
  });

  test('keeps server settings the page does not show', () => {
    const base = settings();
    const values = toFormValues(base, '');
    values.server.port = 9000;

    expect(toUpdateRequest(values, base).server).toEqual({
      port: 9000,
      searchSettings: { snapshotIntervalHours: 4 },
    });
  });

  test('sends untouched backups back exactly, cron schedule included', () => {
    const base = settings({
      backup: {
        configurations: [
          {
            enabled: true,
            schedule: { type: 'cron', cron: '0 4 * * *' },
            outputs: [
              {
                type: 'file',
                outputPath: '',
                archiveFormat: 'zip',
                maxBackups: 3,
              },
            ],
          },
        ],
      },
    });

    const req = toUpdateRequest(toFormValues(base, ''), base);

    expect(req.backup).toEqual(base.backup);
  });

  test('keeps a cron schedule when only the output changes', () => {
    const base = settings({
      backup: {
        configurations: [
          {
            enabled: true,
            schedule: { type: 'cron', cron: '0 4 * * *' },
            outputs: [
              {
                type: 'file',
                outputPath: '',
                archiveFormat: 'zip',
                maxBackups: 3,
              },
            ],
          },
        ],
      },
    });
    const values = toFormValues(base, '');
    values.backups.archiveFormat = 'targz';

    const [config] = toUpdateRequest(values, base).backup?.configurations ?? [];

    expect(config?.schedule).toEqual({ type: 'cron', cron: '0 4 * * *' });
    expect(config?.outputs[0]).toMatchObject({
      archiveFormat: 'tar',
      gzip: true,
    });
  });

  test('turning backups on adds a configuration', () => {
    const base = settings({ backup: { configurations: [] } });
    const values = toFormValues(base, '');
    values.backups.enabled = true;

    expect(toUpdateRequest(values, base).backup?.configurations).toEqual([
      {
        enabled: true,
        schedule: {
          type: 'every',
          increment: 1,
          unit: 'day',
          offsetMs: 3 * 60 * 60 * 1000,
        },
        outputs: [
          {
            type: 'file',
            outputPath: '',
            maxBackups: 3,
            archiveFormat: 'tar',
            gzip: false,
          },
        ],
      },
    ]);
  });

  test('turning backups off removes every configuration', () => {
    const base = settings();
    const values = toFormValues(base, '');
    values.backups.enabled = false;

    expect(toUpdateRequest(values, base).backup?.configurations).toEqual([]);
  });
});

describe('validateGeneralSettings', () => {
  test('passes the saved settings', () => {
    expect(validateGeneralSettings(toFormValues(settings(), ''))).toEqual({});
  });

  test('flags a bad URL, port and empty number fields', () => {
    const values = toFormValues(settings(), 'not a url');
    values.server.port = 70000;
    values.logging.roll.increment = Number.NaN;
    values.backups.maxBackups = -1;

    expect(Object.keys(validateGeneralSettings(values))).toEqual([
      'server.backendUri',
      'server.port',
      'logging.roll.increment',
      'backups.maxBackups',
    ]);
  });

  test('ignores fields that a switch has hidden', () => {
    const values = toFormValues(settings(), '');
    values.logging.roll.onSchedule = false;
    values.logging.roll.increment = 0;
    values.backups.enabled = false;
    values.backups.increment = 0;

    expect(validateGeneralSettings(values)).toEqual({});
  });
});
