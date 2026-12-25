import assert from 'node:assert/strict';
import test from 'node:test';
import { Soundboard } from '../common/sidscore-soundboard';
import { SidScoreRuntimeServiceImpl } from '../node/sidscore-runtime-service-impl';

const pad = { tune: 5, name: 'Launch', voice: 1, ticks: 8, priority: 10, retrigger: 'IGNORE' };

test('soundboard groups named effects and limits shortcuts to loaded pads', () => {
  const board = new Soundboard();
  board.reset({ scoreId: '1', effects: [
    pad, { ...pad, name: 'PaddleHit' }, { ...pad, tune: 6, name: 'BrickScore' }
  ] });
  assert.equal(board.groups().size, 2);
  assert.equal(board.groups().get(5)?.length, 2);
  assert.equal(board.shortcut('2'), 'PaddleHit');
  assert.equal(board.shortcut('4'), undefined);
  assert.equal(board.shortcut('Enter'), undefined);
  board.reset();
  assert.equal(board.shortcut('1'), undefined);
});

test('ignored triggers preserve ownership and old events cannot affect a new session', () => {
  const board = new Soundboard();
  const event = { scoreId: '1', name: 'Launch', voice: 1, state: 'active' };
  board.reset({ scoreId: '1', effects: [pad] });
  board.receive(event);
  board.receive({ ...event, state: 'ignored' });
  assert.equal(board.active.get('Launch'), 1);
  board.receive({ ...event, state: 'preempted' });
  assert.equal(board.active.size, 0);
  board.receive(event);
  board.reset({ scoreId: '2', effects: [pad] });
  board.receive(event);
  assert.equal(board.active.size, 0);
});

class TestRuntime extends SidScoreRuntimeServiceImpl {
  receive(type: number, payload: Buffer): void {
    this.handleFrame({ type, payload, timestampNanos: '0', flags: 0, sequence: 1 });
  }
}

test('SRAP decodes live catalogs and states without rounding score IDs', async t => {
  const service = new TestRuntime();
  t.after(() => service.dispose());
  const board = new Soundboard();
  service.setClient({
    onSidScoreEffectCatalog: event => board.reset(event),
    onSidScoreEffectState: event => board.receive(event)
  });
  const id = Buffer.alloc(8, 255);
  const name = Buffer.from('\x06\x00Launch');
  service.receive(0x2a, Buffer.concat([
    id, Buffer.from([1, 0, 0, 0, 5, 0]), name,
    Buffer.from([1, 8, 0, 0, 0, 10]), Buffer.from('\x06\x00IGNORE')
  ]));
  assert.deepEqual(board.catalog, { scoreId: '18446744073709551615', effects: [pad] });
  service.receive(0x2b, Buffer.concat([id, name, Buffer.from('\x01\x06\x00active')]));
  assert.equal(board.active.get('Launch'), 1);
  service.receive(0x02, Buffer.from([1, 0, 255, 1, 0, 0, 0, 0]));
  await assert.rejects(service.controlEffect('1', 'Launch', false), /does not support/);
});
