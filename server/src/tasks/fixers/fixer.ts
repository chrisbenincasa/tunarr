import type { Logger } from '@/util/logging/LoggerFactory.js';

export default abstract class Fixer {
  protected abstract logger: Logger;

  // False if the fixed data isn't required for proper server functioning
  canRunInBackground: boolean = false;

  async run() {
    try {
      this.logger.debug({ fixer: this.constructor.name }, 'Running fixer');
      await this.runInternal();
    } catch (e) {
      this.logger.error(
        { err: e, fixer: this.constructor.name },
        'Error when running fixer',
      );
      throw e;
    }
  }

  protected abstract runInternal(): Promise<void>;
}
