import assert from 'node:assert/strict';
import test from 'node:test';

import { ConnectionHandler, Emitter, ILogger, RpcConnectionHandler } from '@theia/core/lib/common';
import { PreferenceService } from '@theia/core/lib/common/preferences';
import { Container } from '@theia/core/shared/inversify';
import backend from '../node/commodore-commander-backend-module';
import {
  SidScoreRuntimeServicePath,
  type SidScoreRuntimeClient,
  type SidScoreScopeSamplesEvent
} from '../common/sidscore-runtime-service';
import { SidScoreRuntimeServiceImpl } from '../node/sidscore-runtime-service-impl';

test('SIDScore runtime clears telemetry when the frontend RPC connection closes', (t) => {
  const service = new TestSidScoreRuntimeService();
  t.after(() => service.dispose());

  const client = new TestSidScoreRuntimeClient();
  service.setClient(client);
  service.queueTestScopeSamples(scopeSamplesEvent([1, 2, 3]));
  assert.equal(service.hasPendingTelemetry(), true);

  client.closeConnection();
  assert.equal(service.hasPendingTelemetry(), false);

  service.queueTestScopeSamples(scopeSamplesEvent([4, 5, 6]));
  assert.equal(service.hasPendingTelemetry(), false);
});

class TestSidScoreRuntimeService extends SidScoreRuntimeServiceImpl {
  queueTestScopeSamples(event: SidScoreScopeSamplesEvent): void {
    this.queueScopeSamples(event);
  }

  hasPendingTelemetry(): boolean {
    return Boolean(
      this.pendingVoiceState ||
      this.pendingScopeBuckets ||
      this.pendingScopeSamples ||
      this.telemetryFlushTimer
    );
  }
}

class TestSidScoreRuntimeClient implements SidScoreRuntimeClient {
  private readonly closeListeners = new Set<() => void>();

  readonly onDidCloseConnection = (listener: () => void): { dispose(): void } => {
    this.closeListeners.add(listener);
    return {
      dispose: () => this.closeListeners.delete(listener)
    };
  };

  onSidScoreScopeSamples(): void {}

  closeConnection(): void {
    for (const listener of this.closeListeners) {
      listener();
    }
  }
}

function scopeSamplesEvent(samples: readonly number[]): SidScoreScopeSamplesEvent {
  return {
    scoreId: 'score',
    blockIndex: '0',
    sampleRate: 44100,
    sampleCount: samples.length,
    voices: [
      {
        voiceIndex: 1,
        samples
      }
    ]
  };
}

test('opening and closing a second window leaves the first SRAP scope connected', async t => {
  // Use the actual RPC target factory so a singleton binding regresses this test.
  const container = new Container();
  container.load(backend);
  container.bind(ILogger).toConstantValue({} as ILogger);
  container.bind(PreferenceService).toConstantValue({} as PreferenceService);
  const handler = container.getAll<ConnectionHandler>(ConnectionHandler)
    .find(h => h.path === SidScoreRuntimeServicePath);
  assert(handler instanceof RpcConnectionHandler);

  function connect() {
    const close = new Emitter<void>();
    const samples: number[] = [];
    const player: SidScoreRuntimeServiceImpl = (handler as RpcConnectionHandler<SidScoreRuntimeClient>).targetFactory({
      onDidOpenConnection: new Emitter<void>().event,
      onDidCloseConnection: close.event,
      onSidScoreScopeSamples: event => samples.push(...event.voices[0].samples)
    });
    t.after(() => { close.fire(); close.dispose(); });
    return { player, samples, close };
  }

  const first = connect();
  first.player['queueScopeSamples'](scopeSamplesEvent([1, 2]));
  const second = connect();
  second.player['queueScopeSamples'](scopeSamplesEvent([3, 4]));
  first.player['flushTelemetry']();
  second.player['flushTelemetry']();
  assert.deepEqual(first.samples, [1, 2]);
  assert.deepEqual(second.samples, [3, 4]);

  second.close.fire();
  await assert.rejects(second.player.scanMidiDevices(), /connection closed/);
  first.player['queueScopeSamples'](scopeSamplesEvent([5, 6]));
  first.player['flushTelemetry']();
  assert.deepEqual(first.samples, [1, 2, 5, 6]);
  assert.deepEqual(second.samples, [3, 4]);
});
