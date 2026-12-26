import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseDevice, suggestDeviceId } from '../common/ultimate-profiles';

const office = { id: 'office', name: 'Office', host: 'office.local' };
const lab = { id: 'lab', name: 'Lab', host: 'lab.local' };
const unexpected = async (): Promise<never> => assert.fail('Unexpected device prompt');

test('first launch continues with the new device and cancellation stops selection', async () => {
  assert.equal(await chooseDevice([], undefined, async () => office, unexpected), office);
  assert.equal(await chooseDevice([], undefined, async () => undefined, unexpected), undefined);
});

test('missing launch ID opens setup for that ID instead of using another device', async () => {
  const device = await chooseDevice([office], 'lab', async id => {
    assert.equal(id, 'lab');
    return lab;
  }, unexpected);
  assert.equal(device, lab);
  assert.equal(await chooseDevice([lab, office], 'office', unexpected, unexpected), office);
});

test('one configured device skips the picker and multiple devices offer a choice', async () => {
  assert.equal(await chooseDevice([lab], undefined, unexpected, unexpected), lab);
  assert.equal(await chooseDevice([office, lab], undefined, unexpected, async () => lab), lab);
});

test('suggested device IDs are non-empty and avoid collisions', () => {
  assert.equal(suggestDeviceId('My Office', []), 'my-office');
  assert.equal(suggestDeviceId('Office', [office]), 'office-2');
  assert.equal(suggestDeviceId('🌍', []), 'c64u');
});
