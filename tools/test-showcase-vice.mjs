// Run locally with npm run test:showcase. Timing uses emulated PAL cycles.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bundledViceLayout } from './vice-embed/runtime-layout.cjs';

const layout = bundledViceLayout();
const resources = layout && path.resolve('packages/theia-extension/assets/vice', layout.packagePath, layout.resourcesPath);
const executable = process.env.VICE_X64SC || (resources && path.join(resources, 'bin',
  process.platform === 'win32' ? 'x64sc.exe' : 'x64sc'));
assert.ok(executable, 'Set VICE_X64SC to the x64sc executable');
const base = path.resolve('example-workspace/out/ricochet');
const symbols = new Map(Array.from(readFileSync(base + '.vs', 'utf8').matchAll(/al C:([\da-f]+) \.(\w+)/gi),
  ([, hex, name]) => [name, parseInt(hex, 16)]));
const hex = (n, width = 4) => n.toString(16).padStart(width, '0');
function address(name, offset = 0) {
  assert.ok(symbols.has(name), 'Missing VICE symbol ' + name);
  return hex(symbols.get(name) + offset);
}

function monitor(commands, cycles) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'cc-vice-'));
  try {
    writeFileSync(path.join(cwd, 'test.mon'), commands.join('\n') + '\n');
    const result = spawnSync(executable, [
      ...(process.env.VICE_X64SC ? [] : ['-directory', path.join(resources, 'share/vice')]),
      '-default', '-console', '-model', 'c64', '-mouse', '-controlport1device', '2',
      '-paddles1inputmouse', '-warp', '+sound', '-initbreak', '0x' + address('demo_input'),
      '-moncommands', 'test.mon', '-monlog', '-monlogname', 'test.log',
      '-autostartprgmode', '1', '-limitcycles', String(cycles), '-autostart', base + '.prg'
    ], { cwd, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' } });
    if (result.error) throw result.error;
    // VICE may exit with failure when it reaches the requested cycle limit.
    if (result.status !== 0 && !/cycle limit|limit of .*cycles/i.test(result.stdout + result.stderr)) {
      throw Error((result.stdout + result.stderr).slice(-1000));
    }
    return readFileSync(path.join(cwd, 'test.log'), 'latin1');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function intro() {
  // The three-byte ASL VICIRQ precedes JSR Score.play.
  const log = monitor(['delete 1', 'trace exec ' + address('irq_1', 3), 'trace store d002 d007', 'x'], 50000000);
  const ticks = Array.from(log.matchAll(/Trace  exec .*\r?\n\.C:.*JSR.*? (\d+)\s*$/gm), m => Number(m[1]));
  const writes = Array.from(log.matchAll(/Trace store d00(\d).*\r?\n.*?A:(\w+).*? (\d+)\s*$/gm),
    m => ({ reg: Number(m[1]), value: parseInt(m[2], 16), cycle: Number(m[3]) }));
  assert.ok(ticks.length >= 2001, 'Incomplete music trace: ' + ticks.length);
  const positions = [new Set(), new Set(), new Set()];
  let jitter = 0;
  let cursor = 0;
  for (let frame = 0; frame < 2000; frame++) {
    const tick = ticks[frame];
    jitter = Math.max(jitter, Math.abs(ticks[frame + 1] - tick - 312 * 63));
    assert.ok(jitter <= 6, 'Music timing drift at frame ' + frame + ': ' + jitter + ' cycles');
    // Ignore the initial placement before the first music tick.
    while (writes[cursor]?.cycle < tick) cursor++;
    const regs = new Map();
    while (writes[cursor]?.cycle < ticks[frame + 1]) {
      const { reg, value, cycle } = writes[cursor++];
      assert.ok(cycle - tick < 47 * 63, 'Late sprite update at frame ' + frame);
      regs.set(reg, value);
    }
    assert.equal(regs.size, 6, 'Missing ball coordinates at frame ' + frame);
    for (let i = 2; i <= 6; i += 2) {
      positions[i / 2 - 1].add(regs.get(i) * 256 + regs.get(i + 1));
      for (let j = 2; j < i; j += 2) {
        assert.ok(Math.abs(regs.get(i) - regs.get(j)) >= 12 || Math.abs(regs.get(i + 1) - regs.get(j + 1)) >= 10,
          'Overlapping balls at frame ' + frame);
      }
    }
  }
  for (const ball of positions) assert.ok(ball.size > 100, 'Insufficient intro movement');
  console.log('2000 PAL frames, maximum music deviation ' + jitter + ' cycles, no late writes or overlaps');
}

function gameplay() {
  const commands = [];
  const read = (name, count = 1) => commands.push('m ' + address(name) + ' ' + address(name, count - 1));
  const set = (name, value) => commands.push('> ' + address(name) + ' ' + value);
  const cue = () => {
    read('sidscore_selected_tune');
    balls();
  };
  const balls = () => {
    read('BallCount');
    commands.push('m d015 d015');
  };
  // Inject calls into unused RAM, returning to the main loop breakpoint.
  function run(...names) {
    const bytes = [];
    for (const name of [...names, 'start_loop']) {
      const target = address(name);
      bytes.push(name === 'start_loop' ? '4c' : '20', target.slice(2), target.slice(0, 2));
    }
    commands.push('> c000 ' + bytes.join(' '), 'g c000');
  }
  let checkpoint = 1; // initbreak
  function stopAt(name) {
    commands.push('break ' + address(name));
    return ++checkpoint;
  }
  function resume(id) {
    commands.push('delete ' + id, 'x');
  }
  function start() {
    const loading = stopAt('start_loop');
    commands.push('g ' + address('start_game'));
    cue();
    return loading;
  }
  function finish(loop, highScore) {
    set('wHudLives', '01 00');
    set('SpriteIndex', '01');
    run('gameIncreaseScore', ...(highScore ? ['gameIncreaseScore'] : []), 'ball_lost');
    cue();
    resume(loop);
    cue();
    commands.push('x');
    cue();
  }
  cue();
  const loading = start();
  stopAt('timed_text_expired');
  resume(loading);
  cue();
  const loop = stopAt('start_loop');
  commands.push('x');
  cue();
  for (const effect of ['launch', 'paddle_hit', 'paddle_power', 'brick_score', 'ball_lost',
    'paddle_shrink', 'level_start', 'paddle_grow', 'extra_life', 'magnet', 'extra_ball']) {
    run('effects_clear', 'sfx_play_' + effect);
    read('sfx_claim', 4);
  }
  set('SpriteIndex', '01');
  for (const event of ['activate_paddle_magnet', 'spawn_extra_ball', 'spawn_extra_ball',
    'spawn_extra_ball', 'paddle_enable_wide', 'paddle_disable_wide']) {
    run('effects_clear', event);
    balls();
    read('sfx_claim', 4);
  }
  for (let level = 2; level <= 7; level++) {
    run('advance_level');
    read('CurrentLevel');
    read('sidscore_selected_tune');
  }
  set('wHudHiScore', '01 00');
  finish(loop, false);
  resume(start());
  const replay = stopAt('start_loop');
  commands.push('x');
  cue();
  finish(replay, true);
  commands.push('quit');
  const log = monitor(commands, 65000000);
  function values(addr, offset = 0) {
    const pattern = new RegExp('>C:' + addr + '  (?:[0-9a-f]{2} ){' + offset + '}([0-9a-f]{2})', 'gi');
    return Array.from(log.matchAll(pattern), m => parseInt(m[1], 16));
  }
  assert.deepEqual(values(address('CurrentLevel')), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(values(address('sidscore_selected_tune')), [1, 2, 2, 5, ...Array(6).fill(5), 3, 3, 1, 2, 5, 4, 4, 1]);
  assert.deepEqual(values(address('sfx_claim'), 3), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 10, 11, 11, 0, 8, 6]);
  const counts = [3, 1, 1, 1, 1, 2, 3, 3, 3, 3, 1, 1, 3, 1, 1, 1, 1, 3];
  assert.deepEqual(values(address('BallCount')), counts);
  assert.deepEqual(values('d015'), counts.map(n => 0xc0 | (2 << n) - 1));
  console.log('Level transitions, ball counts, sprite masks, music cues and sound effects passed');
}

intro();
gameplay();
