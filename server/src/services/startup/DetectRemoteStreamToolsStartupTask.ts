import { inject } from 'inversify';
import { RemoteStreamToolService } from '../RemoteStreamToolService.ts';
import { SimpleStartupTask } from './IStartupTask.ts';

export class DetectRemoteStreamToolsStartupTask extends SimpleStartupTask {
  constructor(
    @inject(RemoteStreamToolService)
    private remoteStreamToolService: RemoteStreamToolService,
  ) {
    super();
  }

  id = DetectRemoteStreamToolsStartupTask.name;

  dependencies: string[] = [];

  getPromise(): Promise<void> {
    return this.remoteStreamToolService.detectTools();
  }
}
