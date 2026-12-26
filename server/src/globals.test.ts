import {
  globalOptions,
  serverOptions,
  setGlobalOptionsUnchecked,
  setServerOptionsUnchecked,
} from './globals.ts';

describe('serverOptions', () => {
  test('does not write server options into the global options', () => {
    setServerOptionsUnchecked({
      database: '/tmp/server-options-test',
      log_level: undefined,
      verbose: 0,
      port: 1234,
      printRoutes: false,
    });
    setGlobalOptionsUnchecked({
      database: '/tmp/global-options-test',
      log_level: 'warn',
      verbose: 0,
    });
    const before = { ...globalOptions() };

    const options = serverOptions();

    expect(options.port).toBe(1234);
    // Undefined server options fall back to the global ones.
    expect(options.log_level).toBe('warn');
    expect(globalOptions()).toEqual(before);
    expect(globalOptions()).not.toHaveProperty('port');
  });
});
