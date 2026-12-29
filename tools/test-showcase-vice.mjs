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

function monitor(commands, cycles, verify, trueDrive = false) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'cc-vice-'));
  try {
    writeFileSync(path.join(cwd, 'test.mon'), commands.join('\n') + '\n');
    const result = spawnSync(executable, [
      ...(process.env.VICE_X64SC ? [] : ['-directory', path.join(resources, 'share/vice')]),
      '-default', '-console', '-model', 'c64', '-mouse', '-controlport1device', '2',
      '-paddles1inputmouse', '-warp', '+sound', '-initbreak', '0x' + address('demo_input'),
      '-moncommands', 'test.mon', '-monlog', '-monlogname', 'test.log',
      '-limitcycles', String(cycles + 15000000),
      // Inject the boot PRG so the real 1541 test spends its time on level reads.
      ...(trueDrive
        ? ['-drive8truedrive', '+trapdevice8', '-8', base + '.d64', '-autostartprgmode', '1', '-autostart', base + '.prg']
        : ['+drive8truedrive', '-trapdevice8', '-autostart', base + '.d64'])
    ], { cwd, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' } });
    if (result.error) throw result.error;
    // VICE may exit with failure when it reaches the requested cycle limit.
    if (result.status !== 0 && !/cycle limit|limit of .*cycles/i.test(result.stdout + result.stderr)) {
      throw Error((result.stdout + result.stderr).slice(-1000));
    }
    verify?.(cwd);
    return readFileSync(path.join(cwd, 'test.log'), 'latin1');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function diskMusic() {
  const commands = ['delete 1', 'break ' + address('demo_screen_ready'), 'break ' + address('level_error'),
    'trace exec ' + address('loading_music_tick'), 'trace exec ' + address('music_tick')];
  commands.push('break ' + address('board_ready'), 'break ' + address('guide_ready'));
  const sequence = [1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8, 0, 9, 0, 10];
  const current = address('CurrentLevel');
  for (let i = 0; i < sequence.length; i++) {
    // Skip the guide before each level and the scoreboard before each intro.
    commands.push('> ' + address('demoFramesLeft') + ' 01 00', 'x');
    commands.push('> ' + address('demoFramesLeft') + ' 01 00', 'x', 'm ' + current + ' ' + current);
  }
  commands.push('quit');
  const log = monitor(commands, 60000000, undefined, true);
  const levels = Array.from(log.matchAll(new RegExp('>C:' + address('CurrentLevel') + '  (..)', 'gi')),
    m => parseInt(m[1], 16));
  assert.deepEqual(levels, sequence);
  const ticks = Array.from(log.matchAll(/Trace  exec .*\r?\n\.C:.*JSR.*? (\d+)\s*$/gm), m => Number(m[1]));
  assert.ok(ticks.length > 500, 'Expected full 1541 transfer times');
  const longest = Math.max(...ticks.slice(1).map((cycle, i) => cycle - ticks[i]));
  console.log('1541 level changes:', ticks.length, 'music calls, longest interval', longest, 'cycles');
  assert.ok(longest < 1.5 * 312 * 63, 'Music interval exceeded 1.5 PAL frames during disk loading');
}

// Simulate a drive that never takes CLK low at TALK turnaround. Only
// replace the sampler in VICE, leaving the actual 1541 and LOAD path active.
function diskTurnaround() {
  const sample = address('sample_talk');
  for (const recover of [true, false]) {
    const commands = [
      'delete 1', 'break ' + address('talk_timeout'), 'break ' + address('level_error'),
      'break ' + address('demo_screen_ready'),
      '> ' + sample + ' a9 80 ea', // LDA #$80 / NOP instead of JSR $eea9
      '> ' + address('demoFramesLeft') + ' 01 00', 'x',
      ...(recover ? ['> ' + sample + ' 20 a9 ee'] : ['x']),
      'x', 'quit'
    ];
    const log = monitor(commands, 22000000, undefined, true);
    const stops = Array.from(log.matchAll(/Stop on +exec ([a-f0-9]+)/gi), m => m[1].toLowerCase());
    const expected = recover ? ['talk_timeout', 'demo_screen_ready'] : ['talk_timeout', 'talk_timeout', 'level_error'];
    assert.deepEqual(stops, ['demo_input', ...expected].map(name => address(name)));
  }
  console.log('1541 TALK timeout, automatic retry and persistent failure prompt passed');
}

function intro() {
  // Keep this continuous timing benchmark on a single screen. Test real dwell times separately.
  const log = monitor(['delete 1', '> ' + address('demoFramesLeft') + ' ff ff',
    'trace exec ' + address('music_tick'), 'trace store d002 d007', 'trace store d015', 'x'], 50000000);
  const masks = Array.from(log.matchAll(/Trace store d015.*\r?\n.*?A:(\w+)/gi), m => parseInt(m[1], 16));
  assert.ok(masks.includes(0xff), 'Expected a full flame trail during the three-ball intro');
  assert.ok(masks.every(mask => (mask & 15) === 15), 'Trail hid an intro ball or paddle');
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

// Inspect the real 6502 output before animation can change any bricks.
function verifyLevelBuffers(cwd) {
  const screens = [
    ['intro', 5, 116, 103, 128], ['breakout', 55, 116, 79],
    ['dig-dug', 69, 116, 79], ['flowers', 48, 116, 87],
    ['pac-man', 101, 116, 79], ['three-balls', 55, 116, 79],
    ['invaders', 84, 20, 71, 128], ['ladybug', 81, 20, 87],
    ['block-drop', 56, 20, 71], ['sky-girders', 50, 20, 71], ['star-swarm', 84, 20, 71]
  ];
  let introPanel;
  const pickups = new Set();
  screens.forEach(([name, bricks, x, y, mask = 0], i) => {
    const { cells } = JSON.parse(readFileSync('example-workspace/ricohet/graphics/' + name + '.screen', 'utf8'));
    const panel = cells.filter((_, index) => index >= 10 * 40 && index % 40 >= 25);
    if (i === 0) introPanel = panel;
    if (i > 0) {
      assert.deepEqual(panel, introPanel, name + ' changed the Itema panel');
      for (const [index, cell] of cells.entries()) {
        if (index % 40 >= 24 || index % 2 || ![0x82, 0x84, 0x86, 0x8a, 0x8c, 0x8e].includes(cell.character)) continue;
        assert.equal(cells[index + 1].character, cell.character + 1, name + ' incomplete pickup at ' + index);
        pickups.add(cell.character);
      }
    }
    const expected = Buffer.from([...cells.map(c => c.character), ...cells.map(c => c.color | mask), bricks, x, y]);
    assert.deepEqual(readFileSync(path.join(cwd, 'level' + i)), expected, 'Unpacked ' + name);
  });
  assert.deepEqual([...pickups].sort(), [0x82, 0x84, 0x86, 0x8a, 0x8c, 0x8e]);
  console.log('All eleven unpacked screens match the source cells, colour masks and level metadata');
}

function guideFire() {
  const commands = ['delete 1', 'break ' + address('guide_ready'),
    '> ' + address('demoFramesLeft') + ' 01 00', 'x',
    'bsave "guide" 0 0400 07e7', 'bsave "colours" 0 d800 dbe7', 'break ' + address('demo_input'), 'x',
    '> dc03 10', '> dc01 00', 'break ' + address('start_loop'), 'x',
    'm ' + address('mode') + ' ' + address('mode'),
    'm ' + address('demoPage') + ' ' + address('demoPage'), 'quit'];
  const log = monitor(commands, 5000000, cwd => {
    const { cells } = JSON.parse(readFileSync('example-workspace/ricohet/graphics/power-ups.screen', 'utf8'));
    const screen = readFileSync(path.join(cwd, 'guide'));
    const colours = readFileSync(path.join(cwd, 'colours')).map(value => value & 15);
    assert.deepEqual(screen, Buffer.from(cells.map(cell => cell.character)));
    assert.deepEqual(colours, Buffer.from(cells.map(cell => cell.color)));
    for (const icon of [0x82, 0x84, 0x86, 0x8a, 0x8c, 0x8e, 0xe0, 0xe2]) {
      assert.ok(screen.includes(Buffer.from([icon, icon + 1])), 'Missing power-up glyphs ' + hex(icon, 2));
    }
  });
  assert.ok(log.includes('>C:' + address('mode') + '  04'), 'Fire on guide starts serve');
  assert.ok(log.includes('>C:' + address('demoPage') + '  00'), 'Fire dismisses guide');
}

function demoSequence() {
  const sequence = [0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8, 0, 9, 0, 10, 0, 1, 0, 2];
  const commands = ['delete 1', 'break ' + address('demo_screen_ready'),
    'trace exec ' + address('demo_input_continue'), 'break ' + address('board_ready'), 'break ' + address('guide_ready')];
  const read = name => commands.push('m ' + address(name) + ' ' + address(name));
  for (let i = 0; i < sequence.length; i++) {
    if (i) {
      commands.push('x');
      read('demoPage');
      read('sidscore_selected_tune');
      if (sequence[i]) {
        commands.push('m d015 d015');
      } else {
        commands.push('m 047f 0489'); // HIGH SCORES at row 3, column 7
      }
      if (i > 2) commands.push('> ' + address('demoFramesLeft') + ' 01 00');
    }
    if (i) commands.push('x');
    if (i === 1) commands.push('trace store d002', 'trace store ' + address('sidscore_selected_tune'));
    if (sequence.indexOf(sequence[i]) === i) {
      commands.push('bsave "level' + sequence[i] + '" 0 1400 1bd2');
    }
    read('CurrentLevel');
    read('BallCount');
    commands.push('m d015 d015');
    if (sequence[i]) {
      read('diskBusy');
      read('diskPulse');
      commands.push('m d020 d020');
      read('StartingXPosition');
      read('StartingYPosition');
      commands.push('m d002 d002', 'm d003 d003');
    }
    read('sidscore_selected_tune');
    // Run a full intro and level, then shorten the remaining waits.
    if (i >= 2) commands.push('> ' + address('demoFramesLeft') + ' 01 00');
  }
  // Drive port 1 fire low during a level demo, just as a mouse click would.
  // Finish the transition IRQ before checking input on the next frame.
  commands.push('break ' + address('start_loop'), 'x', '> dc03 10', '> dc01 00', 'x');
  read('CurrentLevel');
  read('BallCount');
  read('sidscore_selected_tune');
  commands.push('quit');
  const log = monitor(commands, 80000000, verifyLevelBuffers);
  const registers = addr => Array.from(log.matchAll(new RegExp('>C:' + addr + '  (..)', 'gi')),
    m => parseInt(m[1], 16));
  const values = name => registers(address(name));
  assert.deepEqual(values('CurrentLevel'), [...sequence, 1]);
  assert.deepEqual(values('BallCount'), [...sequence.map(level => level ? 1 : 3), 1]);
  assert.deepEqual(registers('d015'), sequence.flatMap(level => level ? [0, 0x03] : [0x0f]));
  const levels = sequence.filter(Boolean);
  assert.deepEqual(values('diskBusy'), levels.map(() => 0));
  assert.ok(values('diskPulse').every(ticks => ticks > 0), 'Expected the loading pulse during disk reads');
  assert.deepEqual(registers('d020').map(value => value & 15), levels.map(() => 0));
  assert.deepEqual(registers('d002'), values('StartingXPosition'));
  assert.deepEqual(registers('d003'), values('StartingYPosition'));
  assert.deepEqual(values('sidscore_selected_tune'),
    [...Array(sequence.length * 2 - 1).fill(1), 2],
    'Title tune stays selected until fire starts the game');
  assert.equal(log.split('Trace store ' + address('sidscore_selected_tune')).length - 1, 1,
    'Only the serve cue may reinitialize music during the demo');
  const screens = log.split('>C:' + address('CurrentLevel'));
  const frames = part => (part.match(/Trace  exec/g) ?? []).length;
  const [intro, guide] = screens[1].split('>C:' + address('demoPage'));
  const [level, leaderboard] = screens[2].split('>C:' + address('demoPage'));
  assert.equal(frames(intro) - 1, 1000);
  assert.equal(frames(guide), 500);
  assert.equal(frames(level), 1000);
  const ballX = Array.from(level.matchAll(/Trace store d002.*\r?\n.*?A:(\w+)/gi), m => parseInt(m[1], 16));
  assert.ok(ballX.length >= 999, 'Incomplete level demo trace');
  assert.ok(new Set(ballX.slice(-500)).size > 12, 'First level demo stuck bouncing vertically');
  assert.equal(frames(leaderboard), 400);
  assert.deepEqual(values('demoPage'), sequence.slice(1).map(level => level ? 1 : 2));
  assert.equal((log.match(/>C:047f  08 09 07 08\s+20 13 03 0f/gi) ?? []).length, 11);
  console.log('20-second intro, 10-second guide, 20-second level, 8-second leaderboard, wraparound and fire to start passed');
}

// Rank tenth and leave the keyboard idle past a complete tune.
// Trace the runtime's own loop point, not just the selected tune number.
function leaderboardMusic() {
  const commands = ['delete 1', 'break ' + address('irq_1'), 'x', 'delete 1'];
  const set = (name, bytes) => commands.push('> ' + address(name) + ' ' + bytes);
  set('mode', '05');
  set('finalScore', '01 01 00');
  set('tallyStep', '01 00 00');
  set('wHudScore', '00 00 00');
  for (let i = 0; i < 9; i++) commands.push('> ' + address('scores', 13 * i) + ' 02 01 00');
  commands.push('break ' + address('begin_name'), 'x', 'delete 1',
    'm ' + address('sidscore_selected_tune') + ' ' + address('sidscore_selected_tune'),
    'break ' + address('name_tick'), 'x', 'ignore 1 $320',
    'trace store d40b', 'trace exec ' + address('v1_start'), 'trace exec ' + address('play__0'), 'x');
  for (const name of ['entryRank', 'mode', 'sidscore_selected_tune']) {
    commands.push('m ' + address(name) + ' ' + address(name));
  }
  commands.push('quit');
  const log = monitor(commands, 25000000);
  const calls = name => log.split('Trace  exec ' + address(name)).length - 1;
  assert.ok(log.includes('>C:' + address('entryRank') + '  09'), 'Last qualifying rank');
  assert.ok(log.includes('>C:' + address('mode') + '  07'), 'Still entering a name');
  const tunes = log.split('>C:' + address('sidscore_selected_tune') + '  ').slice(1).map(part => part.slice(0, 2));
  assert.deepEqual(tunes, ['01', '04'], 'Only switch to the high-score tune when name entry begins');
  assert.equal(calls('play__0'), 801, 'Music continues on every name-entry tick');
  assert.equal(calls('v1_start'), 1, 'SIDScore looped the tune during name entry');
  // Initials has a continuous eighth-note bass. Measure actual SID attacks,
  // since a regular play call alone cannot detect uneven note lengths.
  const bass = Array.from(log.matchAll(/Trace store d40b.*\r?\n.*?A:(\w+).*? (\d+)\s*$/gim),
    m => ({ gate: parseInt(m[1], 16) & 1, cycle: Number(m[2]) }));
  const attacks = bass.filter((write, i) => write.gate && !bass[i - 1]?.gate);
  assert.equal(attacks.length, 67, 'Bass attacks across a full name-entry loop');
  // The trace starts one tick into the first note. Compare complete notes
  // within the first eight bars, before the loop restarts.
  for (let i = 2; i < 64; i++) {
    const drift = attacks[i].cycle - attacks[1].cycle - (i - 1) * 12 * 19656;
    assert.ok(Math.abs(drift) <= 6, 'Leaderboard bass attack ' + i + ' drifted by ' + drift + ' cycles');
  }
  console.log('Tenth-place music continued through a full SIDScore loop');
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
    set('wHudScore', '00 01 00');
    run('gameIncreaseScore', ...(highScore ? ['gameIncreaseScore'] : []), 'ball_lost');
    cue();
    resume(loop);
    cue();
    const name = stopAt('name_tick');
    commands.push('x');
    read('entryRank');
    // Type A or B on the actual name-entry IRQ, then Return on column 0.
    const results = stopAt('start_intro_sequence');
    commands.push('delete ' + name, 'watch store dc00', '> dc01 00',
      ...Array(highScore ? 5 : 3).fill('x'), highScore ? '> dc03 10' : '> dc03 04',
      'x', '> dc03 00', 'x', 'x', '> dc03 02', 'x', '> dc03 00', 'delete ' + (++checkpoint));
    commands.push('x');
    cue();
    read('wHudHiScore');
    resume(results);
    cue();
    commands.push('m ' + address('scores', 3) + ' ' + address('scores', 3));
    commands.push('m ' + address('scores', 16) + ' ' + address('scores', 16));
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
  const transitions = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 2]; // Include wraparound and the next level.
  for (let i = 0; i < transitions.length; i++) {
    set('difficulty', i === 0 ? '00' : i === 8 ? '02' : '01');
    run('advance_level');
    read('wHudLives');
    if (i === 3) commands.push('m 058c 058e');
    read('CurrentLevel');
    read('BrickCount');
    read('livesSparkleTicks');
    if (transitions[i] === 4) read('StartingXPosition', 2);
    read('sidscore_selected_tune');
  }
  set('wHudHiScore', '01 01 00');
  finish(loop, false);
  resume(start());
  const replay = stopAt('start_loop');
  commands.push('x');
  cue();
  finish(replay, true);
  commands.push('quit');
  const log = monitor(commands, 95000000);
  function values(addr, offset = 0) {
    const pattern = new RegExp('>C:' + addr + '  (?:[0-9a-f]{2} ){' + offset + '}([0-9a-f]{2})', 'gi');
    return Array.from(log.matchAll(pattern), m => parseInt(m[1], 16));
  }
  assert.deepEqual(values(address('CurrentLevel')), transitions);
  assert.deepEqual(values(address('livesSparkleTicks')), transitions.map((_, i) => i === 8 ? 0 : 32),
    'Easy and Normal award one life, including on wraparound');
  assert.deepEqual(values(address('wHudLives')), [7, 8, 9, 0x10, 0x11, 0x12, 0x13, 0x14, 0x14, 0x15, 0x16]);
  assert.deepEqual([0, 1, 2].map(i => values('058c', i)[0]), [...Buffer.from('010')]);
  assert.deepEqual(values(address('BrickCount')), [69, 48, 101, 55, 84, 81, 56, 50, 84, 55, 69]);
  assert.deepEqual(values(address('StartingXPosition')), [116]);
  assert.deepEqual(values(address('StartingXPosition'), 1), [79]);
  assert.deepEqual(values(address('sidscore_selected_tune')), [1, 2, 2, 5, ...Array(transitions.length).fill(5), 3, 3, 4, 1, 2, 5, 3, 3, 4, 1]);
  assert.deepEqual(values(address('wHudHiScore')), [1, 2]);
  assert.deepEqual(values(address('entryRank')), [1, 0]);
  assert.deepEqual(values(address('scores', 3)), [4, 2]);
  assert.deepEqual(values(address('scores', 16)), [1, 4]);
  assert.deepEqual(values(address('sfx_claim'), 3), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 10, 11, 11, 0, 8, 6]);
  const counts = [3, 1, 1, 1, 1, 2, 3, 3, 3, 3, 1, 1, 0, 3, 1, 1, 1, 1, 0, 3];
  assert.deepEqual(values(address('BallCount')), counts);
  assert.deepEqual(values('d015'), counts.map(n => n ? (2 << n) - 1 : 0));
  console.log('Level transitions, ball counts, sprite masks, music cues and sound effects passed');
}

// The monitor stops inside an IRQ, so test routines execute without another
// frame changing the fixture. $c000-$c100 is outside the loaded program.
function physics() {
  const commands = ['delete 1', 'break c100'];
  let checkpoint = 1; // VICE keeps incrementing IDs even after deleting a trace.
  const checks = [];
  const set = (addr, ...bytes) => commands.push('> ' + addr + ' ' + bytes.map(n => hex(n & 255, 2)).join(' '));
  const ball = (i, ...bytes) => set(address('SpriteMem', i * 8), ...bytes);
  const history = (i, x, y) => set(address('fracX', i * 8), 0, 0, x, y);
  function call(...routines) {
    const code = routines.flatMap(name => {
      const dest = address(name);
      return ['20', dest.slice(2), dest.slice(0, 2)];
    });
    commands.push('> c000 ' + code.join(' ') + ' 4c 00 c1', 'g c000');
  }
  function expect(label, addr, ...bytes) {
    commands.push('m ' + addr + ' ' + hex(parseInt(addr, 16) + bytes.length - 1));
    checks.push({ label, addr, expected: bytes.map(n => n & 255) });
  }
  const first = address('SpriteMem', 8);
  const tributes = ['DAVID C.', 'MARTIN G.', 'STAVROS F.', 'ROB H.', 'MANFRED T.',
    'CHRIS H.', 'JOHN T.', 'MATT G.', 'ANDREW B.', 'MARTIN W.'];
  call('draw_board');
  for (const [i, name] of tributes.entries()) {
    const row = 0x400 + 40 * (7 + i);
    const letters = [...name.padEnd(10)].map(c => c.charCodeAt(0) & 63);
    expect('starter record ' + name, address('scores', 13 * i), 0x50, 0, 0, ...letters);
    expect('starter name ' + name, hex(row + 5), ...letters);
    expect('starter points ' + name, hex(row + 16), ...Buffer.from('000050'));
  }
  expect('two-digit rank', hex(0x400 + 40 * 16 + 2), 49, 48);
  set(address('wHudScore'), 0x50, 0, 0);
  call('rank_score');
  expect('50 ties the starter cutoff', address('entryRank'), 255);
  set(address('wHudScore'), 0x51, 0, 0);
  call('rank_score');
  expect('51 beats all starter entries', address('entryRank'), 0);
  set(address('wHudScore'), 0, 0, 0);
  // Reproduce three intro contacts, then overlap their trails to check
  // that the four shared sprites follow independent paths.
  set(address('mode'), 1);
  set(address('CurrentLevel'), 0);
  set(address('BallCount'), 3);
  set(address('demoReturns'), 3);
  ball(0, 100);
  for (const i of [1, 2, 3, 1]) {
    set(address('SpriteIndex'), i);
    history(i, 104, 224);
    ball(i, 104, 228, 0, 64, 0, 0, 0);
    call('check_paddle_collision');
    expect('demo return strength for ball ' + i, address('SpriteMem', i * 8 + 3), i === 3 ? -76 : -60);
  }
  expect('only third contact ignites', address('trailCount'), 0, 0, 1);
  for (const i of [1, 2]) {
    set(address('SpriteIndex'), i);
    call('start_trail');
  }
  for (let tick = 0; tick < 3; tick++) {
    for (let i = 1; i <= 3; i++) ball(i, 40 * i + tick * (i - 2), 220 - tick * 5);
    call('publish_blasts', 'publish_trail');
  }
  expect('one flame per ball before extra embers', 'd008', 39, 215, 80, 215, 121, 215, 40, 220);
  expect('three flames and one flare', '07fc', 157, 157, 157, 158);
  call('trail_ball_lost');
  expect('intro loss only clears its own trail', address('trailCount'), 4, 0, 4);
  // A level preview has one ball. Its automatic serve does not count.
  set(address('CurrentLevel'), 1);
  set(address('SpriteIndex'), 1);
  call('reset_level_ball');
  ball(0, 100);
  ball(1, 104, 227, 0, 0, 0, 0, 2);
  call('check_paddle_collision');
  expect('demo serve leaves countdown intact', address('demoReturns'), 3);
  expect('demo serve has no flame', address('trailCount'), 0);
  for (const speed of [-60, -60, -76]) {
    history(1, 104, 224);
    ball(1, 104, 228, 0, 64, 0, 0, 0);
    call('check_paddle_collision');
    expect('level demo return strength', address('SpriteMem', 11), speed);
  }
  call('publish_blasts', 'publish_trail', 'move_vertically', 'publish_blasts', 'publish_trail');
  expect('level demo lights the first flame beside the ball and paddle', 'd015', 0x13);
  expect('level demo trail begins at contact', 'd008', 104, 227);
  // At either limit, clamping a wide paddle under the ball used to
  // produce a centre hit on both alternating aim directions.
  call('paddle_enable_wide_silent');
  for (const [x, paddle, vx] of [[194, 174, 32], [38, 34, -32]]) {
    for (const toggle of [0, 1]) {
      set(address('demoInputToggle'), toggle);
      history(1, x, 224);
      ball(1, x, 228, 0, 64, 0, 0, 0);
      call('demo_input_continue', 'check_paddle_collision');
      expect('wide demo paddle aims away from centre', address('SpriteMem'), paddle);
      expect('wide demo paddle returns at an angle', address('SpriteMem', 10), vx);
    }
  }
  call('paddle_disable_wide_silent');
  set(address('CurrentLevel'), 0);
  set('d015', 15);
  call('reset_trails', 'publish_blasts');
  set(address('mode'), 0);
  set(address('SpriteIndex'), 1);
  set(address('BallCount'), 2);
  set(address('bFireButtonPressed'), 0);
  history(1, 100, 100);
  ball(1, 100, 100, 5, 0, 0, 0, 0);
  call(...Array(16).fill('move_horizontally'));
  expect('fractional travel right', first, 105);
  set(address('SpriteMem', 10), -5);
  call(...Array(16).fill('move_horizontally'));
  expect('fractional travel left', first, 100);
  call(...Array(4).fill('move_vertically'));
  expect('gravity accumulates 20 sixteenths', first, 100, 101, -5, 8);
  expect('vertical remainder', address('fracY', 8), 4);
  for (const [name, vx, vy] of [
    ['speed_left', -112, 0], ['speed_right', 112, 0], ['speed_up', 0, -112], ['speed_down', 0, 112]
  ]) {
    ball(1, 100, 100, vx, vy);
    call(name);
    expect(name + ' saturates', first, 100, 100, vx, vy);
  }

  // Brick at screen column 10, row 8 starts at VIC position (104,114).
  commands.push('fill 0400 07e7 20');
  set('054a', 0xf0, 0xf1);
  for (const [label, x, y, dx, dy, result] of [
    ['side', 86, 110, 4, 1, [86, 111, -64, 16]],
    ['underside', 100, 117, 1, -4, [101, 117, 16, 64]],
    ['diagonal corner', 86, 99, 4, 4, [86, 99, -64, -64]],
    ['maximum downward step', 98, 96, 0, 7, [98, 99, 0, -112]],
    ['maximum leftward step', 118, 110, -7, 0, [114, 110, 112, 0]],
    ['moving away', 86, 110, -2, 0, [84, 110, -32, 0]]
  ]) {
    history(1, x, y);
    ball(1, x + dx, y + dy, dx * 16, dy * 16);
    call('check_brick_collision');
    expect(label, first, ...result);
  }
  // At a concave seam both surfaces must reflect, with just one award.
  set('0522', 0x80, 0x81);
  set('0548', 0x80, 0x81);
  set(address('BrickCount'), 20);
  history(1, 86, 99);
  ball(1, 90, 103, 64, 64);
  call('check_brick_collision');
  expect('adjoining faces', first, 86, 99, -64, -64);
  expect('one brick removed', address('BrickCount'), 19);
  expect('awarded brick cleared', '0522', 32, 32);
  expect('other face retained', '0548', 0x80, 0x81);

  for (const [label, ax, ay, bx, by, vx, vy, otherX, otherY, expected] of [
    ['glancing hit', 100, 100, 112, 102, 32, 16, -32, 0, [100, 101, -32, 16]],
    ['vertical hit', 100, 100, 102, 110, 16, 32, 0, -32, [101, 100, 16, -32]],
    ['already separating', 100, 100, 108, 102, -16, 16, 16, 0, [97, 101, -16, 16]]
  ]) {
    history(1, ax, ay);
    history(2, bx, by);
    ball(1, ax + vx / 16, ay + vy / 16, vx, vy, 0, 0, 0);
    ball(2, bx + otherX / 16, by + otherY / 16, otherX, otherY, 0, 0, 0);
    call('check_ball_collisions');
    expect(label, first, ...expected);
    expect(label + ' conserves momentum', address('SpriteMem', 18), vx + otherX - expected[2], vy + otherY - expected[3]);
  }
  set(address('BallCount'), 3);
  for (let i = 1; i <= 3; i++) {
    history(i, 76 + 12 * i, 100);
    ball(i, 80 + 10 * i, 100, 32 * (2 - i), 0, 0, 0, 0);
  }
  call('check_ball_collisions');
  for (let i = 1; i <= 3; i++) {
    expect('three-ball separation', address('SpriteMem', i * 8), 76 + 12 * i, 100);
  }
  set(address('BallCount'), 2);
  ball(0, 100);
  // The visible paddle starts at 224 + 18. The ball occupies rows 5..14.
  const contactY = 224 + 18 - 15;
  function edgeShot(label, x, vx, impactX, rebound) {
    history(1, x, contactY - 2);
    ball(1, x, contactY - 2, vx, 110, 0, 0, 0);
    call('move_vertically', 'move_horizontally', 'check_paddle_collision');
    expect(label, first, impactX, contactY, rebound, -108);
  }
  set(address('paddleSpin'), 0);
  edgeShot('fast shot leaving right edge', 122, 112, 124, 72);
  edgeShot('fast shot leaving left edge', 86, -112, 84, -72);
  edgeShot('shallow horizontal travel', 124, 64, 125, 74);
  history(1, 104, contactY - 2);
  ball(1, 104, contactY - 1, 0, 16, 0, 0, 0);
  call('check_paddle_collision');
  expect('still one pixel above paddle', first, 104, contactY - 1, 0, 16);
  history(1, 126, contactY - 2);
  ball(1, 126, contactY - 2, 112, 110, 0, 0, 0);
  call('move_vertically', 'move_horizontally', 'check_paddle_collision');
  expect('clear miss stays a miss', first, 133, contactY + 5, 112, 112);
  for (const [x, movement, speed] of [[104, 0, 0], [96, 0, -32], [112, 0, 32], [104, 30, 16], [104, -30, -16]]) {
    set(address('previousPaddleX'), 100 - movement);
    history(1, x, 224);
    ball(1, x, 228, 0, 64, 0, 0, 0);
    call('measure_paddle_motion', 'check_paddle_collision');
    expect('paddle hit at ' + x + ', motion ' + movement, first, x, contactY, speed, -60);
  }
  set(address('paddleSpin'), 0);
  for (const difficulty of [0, 1, 2]) {
    set(address('difficulty'), difficulty);
    for (const x of [80, 81, 82, 83, 125, 126, 127, 128]) {
      history(1, x, 225);
      ball(1, x, 229, 0, 64, 0, 0, 0);
      call('check_paddle_collision');
      const margin = difficulty === 2 ? 0 : 2;
      const caught = x >= 83 - margin && x <= 125 + margin;
      expect('paddle margin ' + difficulty + ' at ' + x, address('SpriteMem', 11), caught ? -60 : 64);
    }
  }
  set(address('difficulty'), 1);
  // Move the bat farther than a half-width while the ball crosses its
  // surface. The crossing happens one sixth or halfway through the tick.
  function movingCatch(label, from, to, x, before, speed) {
    ball(0, to);
    set(address('previousPaddleX'), from);
    history(1, x, contactY - before);
    ball(1, x, contactY - before + 6, 0, 96, 0, 0, 0);
    call('measure_paddle_motion', 'check_paddle_collision');
    expect(label, first, x, contactY, speed, -92);
  }
  movingCatch('fast rightward mouse catch', 100, 130, 109, 1, 16);
  movingCatch('fast leftward mouse catch', 130, 100, 129, 1, -16);
  movingCatch('full rightward dial sweep', 26, 198, 116, 3, 16);
  movingCatch('full leftward dial sweep', 198, 26, 116, 3, -16);
  ball(0, 198);
  set(address('previousPaddleX'), 100);
  history(1, 144, 226);
  ball(1, 144, 232, 0, 96, 0, 0, 0);
  call('measure_paddle_motion', 'check_paddle_collision');
  expect('sweeping through the lane after impact is too late', first, 144, 232, 0, 96);
  // The ball moves six pixels right while the paddle moves 90 left.
  // Halfway through the tick their centres coincide at X=157.
  ball(0, 96);
  set(address('previousPaddleX'), 186);
  history(1, 142, 224);
  ball(1, 142, 224, 96, 94, 0, 0, 0);
  call('measure_paddle_motion', 'move_vertically', 'move_horizontally', 'check_paddle_collision');
  expect('diagonal catch uses both positions at impact', first, 145, contactY, -16, -92);
  history(1, 145, 224);
  ball(1, 145, 230, 0, 96, 0, 1, 4);
  call('check_paddle_collision');
  expect('magnetic catch follows moving paddle', first, 100, contactY, 0, 0, 0, 0, 7);
  ball(0, 100);
  set(address('previousPaddleX'), 130);
  call('measure_paddle_motion');
  history(1, 104, 225);
  ball(1, 104, contactY, 0, 4, 0, 0, 0);
  call('check_paddle_collision');
  expect('weak impact rests on paddle', first, 104, contactY, 0, 0, 0, 0, 3);
  set(address('bFireButtonPressed'), 1);
  call('check_paddle_collision');
  expect('resting ball relaunch', first, 104, contactY, -16, -108);
  expect('normal returns and serves leave no trail', address('trailCount'), 0, 0, 0);
  set(address('bFireButtonPressed'), 0);
  history(1, 104, 228);
  ball(1, 104, 232, 0, 64);
  call('check_paddle_collision');
  expect('cannot catch a missed ball from below', first, 104, 232, 0, 64);
  for (const [paddle, x, speed] of [[26, 210, -48], [198, 20, 48]]) {
    ball(0, paddle);
    ball(1, x, 100, 0, 0, 0, 0, 4);
    call('apply_paddle_magnetism');
    expect('magnet pulls across playfield', first, x, 100, speed, 0);
  }
  ball(0, 100);
  ball(1, 160, 160, 0, 64, 0, 1, 4);
  call('apply_paddle_magnetism');
  expect('pull strengthens while falling', first, 160, 160, -80, 64);
  ball(1, 101, 170, 0, 80);
  call('apply_paddle_magnetism');
  expect('ease into the centre', first, 101, 170, 24, 80);
  commands.push('fill 0400 07e7 20');
  set(address('BrickCount'), 20);
  set('054a', 0x8a, 0x8b);
  history(1, 86, 110);
  ball(1, 90, 111, 64, 16, 0, 0, 0);
  call('check_brick_collision');
  expect('pickup starts pull without reflecting', first, 90, 111, 0, 0, 0, 1, 4);
  call('apply_paddle_magnetism', 'move_vertically');
  expect('magnet adds to gravity', first, 90, 111, 48, 3);
  set(address('wHudScore'), 0, 0);
  set(address('drillHits'), 2);
  set('054a', 0x80, 0x81);
  history(1, 98, 96);
  ball(1, 98, 103, 0, 112);
  call('check_brick_collision');
  expect('magnetic hit clears both halves', '054a', 32, 32);
  expect('light recoil without rollback', first, 98, 103, 0, -12, 0, 1, 4);
  expect('magnet preserves drill charges', address('drillHits'), 2);
  ball(0, 180);
  call('apply_paddle_magnetism', 'move_vertically');
  expect('recoil retains horizontal attraction', first, 98, 102, 48, -9);
  call(...Array(8).fill('move_vertically'));
  expect('pull resumes through the cleared row', first, 98, 104, 48, 15);
  set(address('drillHits'), 0);
  set('054a', 0x84, 0x85);
  history(1, 86, 110);
  ball(1, 90, 111, 64, 16);
  call('check_brick_collision');
  expect('magnetic side hit retains sideways motion', first, 90, 111, 64, -12, 0, 1, 4);
  expect('magnet collects Dynamite', '054a', 32, 32);
  expect('magnet queues explosion', address('blastTail'), 1);
  expect('each magnetic hit scores once', address('wHudScore'), 2, 0);
  ball(0, 100);
  for (const code of [0xe0, 0xf0]) {
    set('054a', code, code + 1);
    history(1, 86, 110);
    ball(1, 90, 111, 64, 16);
    call('check_brick_collision');
    expect('magnet ignores tile ' + code, first, 90, 111, 64, 16, 0, 1, 4);
    expect('tile stays intact ' + code, '054a', code, code + 1);
  }
  expect('magnet, ordinary brick and Dynamite removed', address('BrickCount'), 17);
  ball(2, 100, 111, -32, 0, 0, 0, 0);
  call('check_ball_collisions', 'resolve_demo_move');
  expect('no deflection by another ball', first, 90, 111, 64, 16);
  history(1, 107, 224);
  ball(1, 106, 230, -16, 96);
  call('check_paddle_collision');
  expect('magnetic catch centres without bouncing', first, 104, contactY, 0, 0, 0, 0, 7);
  ball(0, 130);
  call('apply_paddle_magnetism', 'follow_paddle', 'check_paddle_collision');
  expect('held until fire', first, 134, contactY, 0, 0, 0, 0, 7);
  set(address('bFireButtonPressed'), 1);
  call('check_paddle_collision');
  expect('release clears magnet', address('SpriteMem', 14), 0);
  history(1, 86, 110);
  ball(1, 90, 111, 64, 16);
  call('check_brick_collision');
  expect('solid brick reflects after release', first, 86, 111, -64, 16);
  set(address('bFireButtonPressed'), 0);
  history(1, 30, 225);
  ball(1, 34, 230, 64, 96, 0, 1, 4);
  call('check_paddle_collision', 'apply_paddle_magnetism');
  expect('missed catch continues below paddle', first, 34, 230, 96, 96);
  ball(1, 34, 242, 64, 96);
  call('move_vertically');
  expect('loss leaves surviving ball unaffected', first, 100, 111, -32, 0, 0, 0, 0);
  set(address('BallCount'), 2);
  set(address('SpriteIndex'), 1);
  call('reset_blasts');
  // The four spare sprites follow the moving paddle. Render after the
  // explosion pass just as the game does, including on the last blast frame.
  const twinkle = ['publish_blasts', 'publish_hud_sparkles', 'publish_sparkles'];
  set('d015', 7);
  ball(0, 108);
  call('paddle_enable_wide', ...twinkle);
  expect('wide paddle grows eight pixels left', address('SpriteMem'), 100);
  expect('wide VIC position matches collisions', 'd000', 100);
  expect('four sparkle sprites preserve both balls', 'd015', 0xf7);
  expect('hires glints preserve multicolour balls', 'd01c', 0x0e);
  expect('wide glints rise in staggered phases', 'd008', 94, 230, 106, 222, 118, 218, 130, 226);
  expect('wide gold and white', 'd02b', 7, 1, 7, 7);
  expect('four different glint frames', '07fc', 41, 44, 46, 42);
  call('paddle_enable_wide');
  expect('repeat pickup keeps the centre', address('SpriteMem'), 100);
  expect('repeat pickup restarts sparkle', address('sparkleTicks'), 32);
  for (const [dial, left] of [[0, 26], [108, 100], [255, 182]]) {
    const pos = address('absolute_paddle_position');
    commands.push('> c000 a9 ' + hex(dial, 2) + ' 20 ' + pos.slice(2) + ' ' + pos.slice(0, 2) + ' 4c 00 c1', 'g c000');
    expect('absolute wide paddle dial ' + dial, address('SpriteMem'), left);
  }
  ball(0, 100);
  call('paddle_disable_wide_silent');
  expect('shrink keeps the centre', address('SpriteMem'), 108);
  for (const [start, left] of [[26, 26], [198, 182]]) {
    ball(0, start);
    call('paddle_enable_wide_silent');
    expect('wide paddle clamped at ' + start, address('SpriteMem'), left);
    call('paddle_disable_wide_silent');
  }
  ball(0, 100);
  call('activate_paddle_magnet', ...twinkle);
  expect('magnet cyan and white', 'd02b', 3, 1, 3, 3);
  expect('normal width sparkle spacing', 'd008', 92, 230, 100, 222, 108, 218, 116, 226);
  ball(0, 115);
  call(...twinkle);
  expect('moving paddle carries rising sparkles', 'd008', 107, 229);
  set(address('blastFrame'), 8);
  set(address('blastMask'), 0x10);
  call(...Array(8).fill(twinkle).flat());
  expect('blasts take priority over sparkles', 'd015', 0x17);
  expect('explosion restores multicolour', 'd01c', 0xfe);
  expect('sparkle timer paused', address('sparkleTicks'), 30);
  call(...twinkle);
  expect('sparkles resume after last explosion frame', 'd015', 0xf7);
  for (let i = 0; i < 2; i++) call(...Array(15).fill(twinkle).flat());
  expect('sparkles finish without disabling balls', 'd015', 7);
  ball(0, 108);
  call('paddle_enable_wide_silent');
  set(address('paddleSpin'), 0);
  edgeShot('fast shot leaving wide paddle', 138, 112, 140, 80);
  movingCatch('wide paddle catches at its outer edge', 180, 100, 178, 3, 64);
  history(1, 112, 224);
  ball(1, 112, 228, 0, 112, 0, 0, 0);
  set(address('bFireButtonPressed'), 1);
  call('measure_paddle_motion', 'check_paddle_collision');
  expect('powered hit on wide paddle', first, 112, contactY, -16, -112);
  const trail = [...twinkle, 'publish_trail'];
  call(...trail);
  expect('no flame ahead of the ball at impact', 'd015', 7);
  for (const [x, y] of [[109, 220], [106, 213], [103, 206], [106, 199]]) {
    ball(1, x, y);
    call(...trail);
  }
  expect('power shot uses four spare sprites', 'd015', 0xf7);
  expect('trail follows the preceding diagonal', 'd008', 103, 206, 106, 213, 109, 220, 112, 227);
  expect('trail narrows from flame to embers', '07fc', 157, 158, 159, 159);
  expect('trail cools from yellow to red', 'd02b', 7, 8, 8, 2);
  ball(1, 109, 192);
  call(...trail);
  expect('trail bends after direction change', 'd008', 106, 199, 103, 206, 106, 213);
  set(address('sparkleTicks'), 1);
  ball(1, 112, 185);
  call(...trail);
  expect('pickup glints take precedence over fire', 'd01c', 0x0e);
  ball(1, 115, 178);
  call(...trail);
  expect('trail keeps tracking behind glints', 'd008', 112, 185, 109, 192);
  expect('trail tapers to two sprites', 'd015', 0x37);
  ball(1, 118, 170);
  call(...trail);
  expect('last ember', 'd015', 0x17);
  ball(1, 121, 162);
  call(...trail);
  expect('trail ends one third up the field', 'd015', 7);
  expect('trail disarmed', address('trailCount'), 0, 0, 0);
  ball(1, 121, 190, 0, 32);
  call('start_trail', ...trail);
  expect('downward rebound stops trail', address('trailCount'), 0, 0, 0);
  ball(2, 110, 120, 16, -32, 0, 0, 4, 6);
  set(address('fracX', 16), 12, 7);
  call('ball_lost');
  expect('surviving ball keeps flags and animation', first, 110, 120, 16, -32, 0, 0, 4, 6);
  expect('surviving ball keeps fractional position', address('fracX', 8), 12, 7);
  expect('last ball remains active', address('BallCount'), 1);

  // Send the ball into the same face to check pickups, stacking and expiry.
  commands.push('fill 0400 07e7 20');
  set(address('BrickCount'), 20);
  set(address('wHudScore'), 0, 0);
  function hit(code) {
    set('054a', code, code + 1);
    history(1, 86, 110);
    ball(1, 90, 111, 64, 16, 0, 0, 0);
    call('check_brick_collision');
  }
  hit(0x8c);
  hit(0x8e);
  expect('drill pickup', address('drillHits'), 3);
  expect('double pickup', address('doubleHits'), 8);
  set('d010', 2); // Preserve an unrelated sprite X bit throughout the effect.
  call(...twinkle);
  expect('score sparkle uses high X coordinates', 'd010', 0xf2);
  expect('gold glints on digits 2–5', 'd008', 32, 88, 40, 80, 48, 76, 56, 84);
  expect('score sparkle colours', 'd02b', 7, 1, 7, 7);
  for (let i = 1; i <= 9; i++) {
    hit(0x80);
    expect('drill bounce on hit ' + i, first, i <= 3 ? 90 : 86, 111, i <= 3 ? 64 : -64);
  }
  expect('drill expired', address('drillHits'), 0);
  expect('double expired', address('doubleHits'), 0);
  expect('space below lives stays clear', hex(0x400 + 40 * 10 + 28), ...Array(9).fill(0x20));
  expect('eight doubled hits and three singles', address('wHudScore'), 0x19, 0);
  expect('only one brick consumed per hit', address('BrickCount'), 9);

  call('reset_blasts');
  set(address('wHudScore'), 0x49, 0, 0);
  set(address('wHudNextExtraLife'), 0x50, 0);
  set(address('wHudLives'), 3, 0);
  hit(0x80);
  call(...twinkle);
  expect('extra life granted', address('wHudLives'), 4);
  expect('green glints over lives digits', 'd008', 50, 120, 54, 112, 58, 108, 62, 116);
  expect('lives sparkle colours', 'd02b', 13, 1, 13, 13);
  set(address('wHudScore'), 0x99, 0, 0);
  hit(0x8e); // Reaching 100 on the pickup itself should sparkle both counters.
  call(...twinkle);
  expect('simultaneous score and lives glints', 'd008', 32, 88, 54, 112, 48, 76, 62, 116);
  expect('both awards visible', 'd02b', 7, 1, 7, 13);
  set(address('blastFrame'), 1);
  set(address('blastMask'), 0x10);
  call(...twinkle);
  expect('blast returns to playfield', 'd010', 2);
  expect('score glints pause for explosion', address('scoreSparkleTicks'), 31);
  expect('lives glints pause for explosion', address('livesSparkleTicks'), 31);
  call(...twinkle);
  expect('counter glints resume', 'd010', 0xf2);
  for (let i = 0; i < 2; i++) call(...Array(15).fill(twinkle).flat());
  call(...twinkle);
  expect('HUD releases all four effect sprites', 'd015', 3);
  expect('HUD releases high X bits', 'd010', 2);
  set('d010', 0);

  // A solid 5x5 patch. Only the thirteen centres inside radius two are hit.
  const brick = (dx, dy) => hex(0x54a + 2 * dx + 40 * dy);
  for (let dy = -2; dy <= 2; dy++) {
    set(brick(-2, dy), ...Array(5).fill([0x80, 0x81]).flat());
  }
  set(address('BrickCount'), 25);
  set(address('wHudScore'), 0, 0);
  set(address('doubleHits'), 8);
  set(address('textTimer'), 0, 0);
  set('d015', 15);
  call('effects_clear');
  const soundTrace = ++checkpoint;
  commands.push('trace store d40f'); // SID voice 3 frequency high byte
  hit(0x84);
  expect('dynamite reflects the ball', first, 86, 111, -64, 16);
  call('blast_tick');
  expect('only the spare SID voice is claimed', address('sfx_claim', 1), 0, 0, 12);
  const blastFrame = ['effects_play', 'publish_blasts', 'blast_tick'];
  const wave = () => call(...Array(8).fill(blastFrame).flat());
  wave();
  call('effects_play', 'publish_blasts');
  expect('four simultaneous blasts with all ball sprites enabled', 'd015', 255);
  expect('centred on the four adjacent bricks', 'd008', 84, 108, 116, 108, 100, 100, 100, 116);
  expect('first explosion frame', '07fc', 33, 33, 33, 33);
  call('blast_tick', ...Array(7).fill(blastFrame).flat());
  expect('last explosion frame', '07fc', 40, 40, 40, 40);
  wave();
  wave();
  call('publish_blasts', ...Array(6).fill('effects_play'));
  commands.push('delete ' + soundTrace);
  expect('last blast releases SID voice 3', address('sfx_claim', 3), 0);
  expect('explosions release only their own sprites', 'd015', 15);
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const destroyed = dx * dx + dy * dy <= 4;
      expect('blast radius ' + dx + ',' + dy, brick(dx, dy), ...(destroyed ? [32, 32] : [128, 129]));
    }
  }
  expect('thirteen bricks including dynamite', address('BrickCount'), 12);
  expect('eight doubled and five single points', address('wHudScore'), 0x21, 0);
  commands.push('fill 0400 07e7 20');
  set(brick(-1, 0), 0xf0, 0xf1);
  set(brick(1, 0), 0xe2, 0xe2);
  set(brick(0, -1), 0x82, 0x83);
  set(address('BrickCount'), 2);
  hit(0x84);
  call('blast_tick');
  wave();
  expect('wall survives', brick(-1, 0), 0xf0, 0xf1);
  expect('speed pad survives', brick(1, 0), 0xe2, 0xe2);
  expect('bonus destroyed without spawning a ball', address('BallCount'), 1);
  expect('last brick completes level', address('BrickCount'), 0);
  expect('level completion pending', address('LevelCompletePending'), 1);
  call('reset_blasts');
  set(address('LevelCompletePending'), 0);
  set('d015', 3);

  for (const [level, travel, gravity] of [[0, 3, 3], [1, 4, 4], [2, 5, 5]]) {
    set(address('difficulty'), level);
    set(address('gravityPhase'), 0);
    set(address('SpriteIndex'), 1);
    history(1, 100, 100);
    ball(1, 100, 100, -64, 0, 0, 0, 0);
    call('prepare_gravity', 'move_horizontally', 'move_vertically', 'prepare_gravity', 'move_vertically');
    expect('travel and gravity ' + level, first, 100 - travel, 100, -64, gravity);
    ball(1, 100, 100, 64, 0, 0, 0, 0);
    call('move_horizontally');
    expect('positive travel ' + level, first, 100 + travel);
  }
  set(address('difficulty'), 1);
  for (const [level, units] of [[1, 17], [2, 18], [3, 19], [4, 20], [10, 20]]) {
    set(address('CurrentLevel'), level);
    set(address('gravityPhase'), 0);
    for (const sign of [-1, 1]) {
      history(1, 100, 100);
      ball(1, 100, 100, sign * 80, 0, 0, 0, 0);
      call(...Array(4).fill('move_horizontally'));
      expect('normal travel on level ' + level, first, 100 + sign * units);
    }
    call(...Array(10).fill(['prepare_gravity', 'move_vertically']).flat());
    expect('normal gravity on level ' + level, address('SpriteMem', 11), units);
  }
  set(address('CurrentLevel'), 0);
  set(address('wHudLives'), 1, 1);
  set(address('BallCount'), 1);
  call('ball_lost');
  expect('100 lives remains playable', address('wHudLives'), 0, 1);
  expect('still playing after life 101', address('mode'), 0);
  set(address('textTimer'), 0, 0);
  // Simulate the right mouse button on CIA1, including a held press.
  set('dc03', 1);
  set('dc01', 0);
  call('select_difficulty', 'select_difficulty');
  expect('one selection per press', address('difficulty'), 2);
  expect('hard marker', hex(0x400 + 14 * 40 + 8), 62);
  set('dc03', 0);
  call('select_difficulty');
  set('dc03', 1);
  call('select_difficulty');
  expect('wrap to easy', address('difficulty'), 0);
  set('dc03', 0);
  call('select_difficulty');

  // Drive the active-low inputs after each CIA keyboard column selection.
  // Each scan starts with the unconnected port and ends on the paddle column.
  const select = address('select_difficulty');
  const selectorWatch = ++checkpoint;
  commands.push('watch store dc00', '> c000 20 ' + select.slice(2) + ' ' + select.slice(0, 2) + ' 4c 00 c1');
  function scan(label, columns, expected) {
    commands.push('g c000', '> dc01 00');
    for (const mask of [0, ...columns, 0]) commands.push('> dc03 ' + hex(mask, 2), 'x');
    expect(label, address('difficulty'), expected);
    expect(label + ' marker', hex(0x400 + (12 + expected) * 40 + 8), 62);
  }
  const release = expected => scan('release', [0, 0, 0], expected);
  scan('up with left shift wraps', [128, 128], 2);
  scan('held up stays put', [128, 128], 2);
  release(2);
  scan('down wraps', [128, 0, 0], 0);
  release(0);
  scan('right', [4, 0, 0], 1);
  release(1);
  scan('left with right shift', [4, 0, 16], 0);
  release(0);
  scan('key 3', [0, 0, 1], 2);
  scan('key 1', [0, 1], 0);
  scan('key 2', [0, 8], 1);
  commands.push('delete ' + selectorWatch);

  // Enter the demo input path with a level already on screen. Stop
  // driving the keyboard matrix before the disk loader takes over.
  const demo = address('demo_input');
  function demoKey(columns, guide = false) {
    commands.push('> c000 20 ' + demo.slice(2) + ' ' + demo.slice(0, 2) + ' 4c 00 c1');
    set(address('CurrentLevel'), guide ? 0 : 4);
    set(address('demoPage'), guide ? 1 : 0);
    set(address('mode'), 1);
    commands.push('watch store dc00', 'g c000', '> dc01 00');
    for (const mask of [0, ...columns]) commands.push('> dc03 ' + hex(mask, 2), 'x');
    commands.push('> dc03 00', 'delete ' + (++checkpoint), 'x');
  }
  demoKey([8]);
  expect('held intro key does not launch', address('mode'), 1);
  for (const [level, columns] of [[0, [1]], [1, [8]], [2, [0, 1]]]) {
    demoKey(columns, level === 1);
    expect('dismiss demo page', address('demoPage'), 0);
    expect('demo shortcut difficulty', address('difficulty'), level);
    expect('start on first level', address('CurrentLevel'), 1);
    expect('opening serve', address('mode'), 4);
    expect('controller pending', address('controlButton'), 0);
    const button = level === 1 ? 4 : 16;
    set('dc03', button);
    set('dc01', 0);
    call('paddle_input');
    expect('first button chooses controller', address('controlButton'), button);
    set('dc03', 0);
  }

  // Pack numeric test inputs independently of the game's decimal arithmetic.
  const bcd = value => value.toString().padStart(6, '0').match(/../g).reverse().map(pair => parseInt(pair, 16));
  const scoreText = value => Buffer.from(value.toString().padStart(6, '0'));
  const hud = row => hex(0x400 + 40 * row + 33);
  set(address('mode'), 0);
  set(address('doubleHits'), 0);
  set(address('BrickCount'), 30);
  for (const threshold of [10000, 100000, 999950]) {
    set(address('wHudScore'), ...bcd(threshold - 1));
    set(address('wHudNextExtraLife'), ...bcd(threshold));
    set(address('wHudLives'), 9, 0);
    call('brick_updates');
    expect('carry to ' + threshold, address('wHudScore'), ...bcd(threshold));
    expect('six digit HUD ' + threshold, hud(5), ...scoreText(threshold));
    expect('award at ' + threshold, address('wHudLives'), 0x10, 0);
    call('brick_updates');
    expect('no repeated award at ' + threshold, address('wHudLives'), 0x10, 0);
  }
  set(address('wHudScore'), ...bcd(999998));
  set(address('doubleHits'), 1);
  call('brick_updates', 'brick_updates');
  expect('double points saturate', address('wHudScore'), ...bcd(999999));
  expect('no life threshold wrap', address('wHudLives'), 0x10, 0);
  for (const [level, raw] of [
    [0, 15], [1, 15], [2, 15], [0, 1], [2, 9999], [1, 10000], [0, 123457],
    [0, 999999], [1, 999999], [2, 499999], [2, 500000], [2, 999999]
  ]) {
    const total = Math.min(999999, Math.floor(raw * [0.5, 1, 2][level]));
    const label = 'difficulty ' + level + ' score ' + raw;
    set(address('difficulty'), level);
    set(address('wHudScore'), ...bcd(raw));
    set(address('wHudHiScore'), ...bcd(10));
    set('0400', 0xf0);
    set('0441', 0xf1);
    call('begin_tally');
    expect(label + ' border', '0400', 0xf0);
    expect(label + ' sidebar', '0441', 0xf1);
    expect(label + ' raw', hex(0x400 + 40 * 9 + 14), ...scoreText(raw));
    expect(label + ' starts at zero', hex(0x400 + 40 * 15 + 14), ...scoreText(0));
    const step = Math.floor(total / 100) + 1;
    const frames = Math.max(1, Math.ceil(total / step));
    for (let i = 1; i < frames; i += 60) call(...Array(Math.min(60, frames - i)).fill('count_points'));
    expect(label + ' before final step', address('wHudScore'), ...bcd((frames - 1) * step));
    call('count_points');
    expect(label, address('wHudScore'), ...bcd(total));
    expect(label + ' record', address('wHudHiScore'), ...bcd(Math.max(total, 10)));
    expect(label + ' best HUD', hud(7), ...scoreText(Math.max(total, 10)));
    expect(label + ' finished', address('mode'), 6);
    expect(label + ' displayed', hex(0x400 + 40 * 15 + 14), ...scoreText(total));
  }
  set(address('difficulty'), 1);
  set(address('mode'), 0);
  // A full list of 100, 90, ... 10. Names identify records during shifts.
  for (let i = 0; i < 10; i++) {
    set(address('scores', 13 * i), i ? (10 - i) * 16 : 0, i ? 0 : 1, 0, i + 1, ...Array(9).fill(32));
  }
  for (const score of [0, 0x09, 0x10]) {
    set(address('wHudScore'), score, 0, 0);
    call('rank_score');
    expect('cutoff rejects ' + score, address('entryRank'), 255);
  }
  set(address('wHudScore'), 0x80, 0, 0);
  call('rank_score', 'begin_name');
  expect('ties follow previous names', address('entryRank'), 3);
  expect('earlier tie retained', address('scores', 26), 0x80, 0, 0, 3);
  expect('score and name move to tenth', address('scores', 117), 0x20, 0, 0, 9);
  const nameCell = hex(0x400 + 40 * 10 + 5);
  expect('inline name prompt', nameCell, ...Array(10).fill(45));
  expect('wait for the next raster tick', 'd015', 0);
  expect('board uses playfield coordinates', 'd010', 0);
  // Check the entire rising sweep, including the restart after two cycles.
  const sweep = [0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 6];
  for (let frame = 0; frame <= 16; frame++) {
    call('name_tick');
    const phases = [0, 8, 12, 4].map(offset => (frame + offset) % 16);
    expect('fourth place digits 2–5, tick ' + frame, 'd008',
      ...phases.flatMap((phase, i) => [152 + i * 8, 129 - phase]));
    expect('full sparkle sweep, tick ' + frame, '07fc', ...phases.map(phase => 41 + sweep[phase]));
    expect('gold with white peak, tick ' + frame, 'd02b', ...phases.map(phase => sweep[phase] === 3 ? 1 : 7));
  }
  call(...Array(16).fill('name_tick'));
  expect('sparkle animation repeats', '07fc', 41, 44, 46, 42);
  const tick = address('name_tick');
  function typeKey(column, bit) {
    commands.push('watch store dc00', '> c000 20 ' + tick.slice(2) + ' ' + tick.slice(0, 2) + ' 4c 00 c1',
      'g c000', '> dc01 00', ...Array(column + 1).fill('x'),
      '> dc03 ' + hex(1 << bit, 2), 'x', '> dc03 00', 'delete ' + (++checkpoint), 'x');
  }
  typeKey(0, 1); // Return
  expect('require a name', address('mode'), 7);
  typeKey(7, 4); // Space
  typeKey(0, 1);
  expect('reject a blank name', address('mode'), 7);
  expect('invalid return keeps sparkles', 'd015', 0xf0);
  typeKey(0, 0);
  typeKey(1, 2); // A
  typeKey(1, 2);
  expect('held letter suppressed', address('nameSize'), 1);
  call('name_tick'); // release for a repeated letter
  typeKey(1, 2);
  expect('repeated letter', nameCell, 1, 1);
  typeKey(0, 0); // Delete
  expect('delete at current rank', nameCell, 1, 45);
  for (const [column, bit] of [[3, 4], [2, 4], [2, 2], [1, 6], [2, 5], [3, 2], [3, 5], [4, 1], [4, 2], [4, 5]]) {
    typeKey(column, bit); // B through K, eleventh letter ignored
  }
  expect('ten letters inline', nameCell, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
  typeKey(0, 1);
  expect('confirmed', address('mode'), 8);
  expect('valid return stops sparkles', 'd015', 0);
  expect('stored name', address('scores', 42), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
  set(address('wHudScore'), ...bcd(999998));
  call('rank_score', 'draw_board');
  expect('six digit leader', hex(0x400 + 40 * 7 + 16), ...scoreText(999998));
  expect('name follows score on redraw', hex(0x400 + 40 * 11 + 5), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
  call('begin_name', 'name_tick');
  expect('first place digits 2–5', 'd008', 152, 105, 160, 97, 168, 93, 176, 101);
  const digits = [[4, 3], [7, 0], [7, 3], [1, 0], [1, 3], [2, 0], [2, 3], [3, 0], [3, 3], [4, 0]];
  const firstName = hex(0x400 + 40 * 7 + 5);
  for (const [digit, key] of digits.entries()) {
    typeKey(...key);
    expect('name accepts ' + digit, firstName, 0x30 + digit);
    typeKey(0, 0);
  }
  typeKey(2, 4); // C
  for (const digit of '6413511') {
    call('name_tick'); // Release between presses, including consecutive ones.
    typeKey(...digits[digit]);
  }
  typeKey(...digits[9]);
  typeKey(0, 1);
  expect('nine-character name after confirmation', firstName, 3, ...Buffer.from('64135119'));
  expect('stored alphanumeric name', address('scores', 3), 3, ...Buffer.from('64135119'));
  set(address('wHudScore'), ...bcd(999999));
  call('rank_score', 'begin_name');
  typeKey(1, 2); // A
  typeKey(5, 4); // Period
  typeKey(7, 4); // Space
  expect('typed space is distinct from unused cells', firstName, 1, 46, 32, 45);
  typeKey(0, 0);
  expect('delete restores placeholder', firstName, 1, 46, 45);
  typeKey(7, 4);
  typeKey(3, 4); // B
  typeKey(0, 1);
  expect('stored A. B', address('scores', 3), 1, 46, 32, 2);
  call('draw_board');
  expect('redrawn A. B', firstName, 1, 46, 32, 2, 32, 32, 32, 32);
  set(address('mode'), 0);
  set(address('textTimer'), 0, 0);
  // Row eight crosses a page boundary when looking up the original colours.
  const offset = 8 * 40 + 2;
  const colours = hex(0xd800 + offset);
  const original = [1, 1, 13, 13, 4, 4, 7, 7, 5, 5, 2, 2];
  set(address('CurrentLevel'), 1);
  set(address('pickupRow'), 7);
  set(address('pickupPhase'), 0);
  set(hex(0x400 + offset), 0x82, 0x83, 0x86, 0x87, 0x8a, 0x8b, 0x8c, 0x8d, 0x8e, 0x8f, 0x80, 0x81);
  set(hex(0x1400 + 1000 + offset), ...original.map(c => c | 0x80));
  set(colours, ...original);
  set(address('textTimer'), 1, 0);
  call('pulse_pickups');
  expect('message pauses pulse', colours, ...original);
  set(address('textTimer'), 0, 0);
  const framesPerColour = 3;
  const pass = () => call(...Array(framesPerColour).fill('pulse_pickups'));
  const dark = [11, 5, 6, 9, 5];
  const light = [15, 13, 14, 8, 13];
  const white = Array(5).fill(1);
  const phases = [dark, light, white, light, dark];
  call('pulse_pickups');
  for (const [i, phase] of phases.entries()) {
    const pairColours = phase.flatMap(c => [c, c]);
    expect(`whole brick fade step ${i}`, colours, ...pairColours, 2, 2);
    if (i < phases.length - 1) {
      call(...Array(framesPerColour - 1).fill('pulse_pickups'));
      expect(`hold fade step ${i}`, colours, ...pairColours, 2, 2);
      call('pulse_pickups');
    }
  }
  set(hex(0x400 + offset), 0x84, 0x85);
  pass();
  expect('both dynamite halves pulse', colours, 15, 15);
  set(hex(0x400 + offset), 32, 32);
  set(colours, 2, 3);
  pass();
  expect('collected brick stops flashing', colours, 2, 3, 1, 1);
  set(hex(0x400 + offset), 0xe0, 0xe0, 0xe1, 0xe1, 0xe2, 0xe2, 0xe3, 0xe3, 0xf0, 0xf1);
  set(colours, ...original);
  set(address('CurrentLevel'), 0);
  pass();
  expect('intro stays unchanged', colours, ...original);
  set(address('CurrentLevel'), 1);
  pass();
  expect('speed pads pulse but walls stay unchanged', colours, 15, 15, 13, 13, 14, 14, 8, 8, 5, 5);
  commands.push('quit');
  const log = monitor(commands, 15000000);
  const frequencies = Array.from(log.matchAll(/Trace store d40f.*\r?\n.*?A:(\w+)/gi), m => parseInt(m[1], 16));
  const attacks = frequencies.flatMap((frequency, tick) => frequency === 0x68 ? [tick] : []);
  assert.deepEqual(attacks, [0, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
    'One noise attack per destroyed brick with two ticks between simultaneous blasts');
  const rows = [...log.matchAll(/^>C:([a-f0-9]+)  (.*)$/gim)];
  assert.equal(rows.length, checks.length, 'Incomplete physics trace');
  checks.forEach(({ label, addr, expected }, i) => {
    assert.equal(rows[i][1], addr, label);
    const actual = rows[i][2].trim().split(/\s+/).slice(0, expected.length).map(n => parseInt(n, 16));
    // VIC colour registers and colour RAM both use the low nibble.
    const location = parseInt(addr, 16);
    const colour = (location >= 0xd020 && location <= 0xd02e) || (location >= 0xd800 && location < 0xdc00);
    assert.deepEqual(colour ? actual.map(value => value & 15) : actual, expected, label);
  });
  console.log(checks.length + ' physics checks passed');
}

// Compare the real IRQ paths, including the first visible frame after the
// board redraw. Calling name_tick directly cannot detect a late sprite write.
function scoreSparkles() {
  const commands = ['delete 1', 'break ' + address('irq_1'), 'x', 'trace store 07fc'];
  const set = (name, bytes) => commands.push('> ' + address(name) + ' ' + bytes);
  function sample() {
    commands.push('x', 'm d008 d010', 'm d015 d015', 'm 07fc 07ff', 'm d02b d02e');
  }
  set('mode', '00');
  set('scoreSparkleTicks', '20');
  set('textTimer', '50 00'); // Freeze the balls while the HUD animates.
  for (let i = 0; i < 32; i++) sample();
  set('mode', '06');
  set('entryRank', '00');
  set('scores', '56 34 12');
  set('textTimer', '01 00');
  commands.push('x', 'm d928 d92d'); // First-place digit colours, row 7, column 16.
  for (let i = 0; i < 32; i++) sample();
  commands.push('quit');
  const log = monitor(commands, 6000000);
  const rows = addr => Array.from(log.matchAll(new RegExp('>C:' + addr + '  (.*)', 'gi')),
    m => m[1].split(/ {3,}/)[0].trim().split(/\s+/).map(byte => parseInt(byte, 16)));
  const lines = Array.from(log.matchAll(/Trace store 07fc\)\s+(\d+)/gi), m => Number(m[1]));
  assert.equal(lines.length, 64);
  assert.ok(Math.max(...lines) < 73, 'Late sparkle pointer on raster line ' + Math.max(...lines));
  assert.deepEqual(rows('d928')[0].map(byte => byte & 15), Array(6).fill(1));
  for (const addr of ['07fc', 'd02b']) {
    const data = rows(addr);
    assert.equal(data.length, 64);
    assert.deepEqual(data.slice(32), data.slice(0, 32), 'Sprite mismatch at ' + addr);
  }
  const positions = rows('d008');
  const masks = rows('d015');
  for (let i = 0; i < 32; i++) {
    assert.equal(masks[i + 32][0], 0xf0);
    // HUD X uses the high bit. First place is two rows lower, with a
    // one-pixel adjustment to put the white flash near the top of the digit.
    assert.deepEqual(positions[i + 32], [...positions[i].slice(0, 8).map((v, j) => v + (j % 2 ? 17 : 120)), 0]);
  }
  console.log('HUD and leaderboard sparkle frames, colours, motion and raster deadlines passed');
}

// Force simultaneous diagonal hits on three separate bricks. Stop at the
// start of each IRQ so monitor setup consumes no emulated frame time.
function busyFrames() {
  const frames = 200;
  const begin = address('music_tick');
  const end = address('irq_animation_end');
  const commands = [
    'delete 1', 'break ' + address('start_loop'), 'g ' + address('start_game'),
    'delete 1', 'break ' + address('irq_1'), 'x',
    '> ' + address('textTimer') + ' 01 00', 'x',
    'm ' + address('sidscore_selected_tune') + ' ' + address('sidscore_selected_tune'),
    '> ' + address('difficulty') + ' 02', // Hard with three balls and all six pickups
    'fill 0400 07e7 20', '> 04f2 82 83 86 87 8a 8b 8c 8d 8e 8f 84 85', '> d015 0f', '> ' + address('BallCount') + ' 03',
    'trace exec ' + begin, 'trace exec ' + end,
    'trace exec ' + address('sfx_play_brick_score'), 'trace store d002 d007'
  ];
  for (let i = 0; i < frames; i++) {
    // Keep four explosion sprites on screen and force the costly neighbour
    // wave alongside three direct hits every eighth frame.
    if (i % 8 === 0) {
      commands.push('> 0c00 0a', '> 0d00 04', '> ' + address('blastHead') + ' 00',
        '> ' + address('blastTail') + ' 01', '> ' + address('blastStep') + ' 01',
        '> 04a8 80 81', '> 04ac 80 81', '> 0482 80 81', '> 04d2 80 81');
    }
    commands.push('> ' + address('BrickCount') + ' 10');
    for (let b = 0; b < 3; b++) {
      commands.push('> ' + hex(0x542 + 8 * b) + ' 80 81',
        '> ' + address('SpriteMem', (b + 1) * 8) + ' ' + hex(22 + 64 * b, 2) + ' 63 70 6e 00 00 00 00');
    }
    commands.push('x', 'm ' + address('BrickCount') + ' ' + address('BrickCount'));
  }
  commands.push('quit');
  const log = monitor(commands, 20000000);
  const ticks = addr => Array.from(log.matchAll(new RegExp('Trace  exec ' + addr + '.*\\r?\\n\\.C:.*? (\\d+)\\s*$', 'gm')), m => Number(m[1]));
  const starts = ticks(begin);
  const ends = ticks(end);
  assert.ok(log.includes('>C:' + address('sidscore_selected_tune') + '  05'), 'Gameplay tune inactive');
  assert.equal(starts.length, frames);
  assert.equal(ends.length, frames);
  assert.equal(log.split('>C:' + address('BrickCount') + '  0d').length - 1, frames * 7 / 8, 'Three direct hits');
  assert.equal(log.split('>C:' + address('BrickCount') + '  09').length - 1, frames / 8, 'Three hits plus four blasts');
  assert.ok(ticks(address('sfx_play_brick_score')).length >= 2 * frames, 'Missing brick effects');
  const writes = Array.from(log.matchAll(/Trace store d00[2-7].*\r?\n.*? (\d+)\s*$/gm), m => Number(m[1]));
  assert.equal(writes.length, frames * 6);
  const latest = Math.max(...starts.map((t, i) => writes[6 * i + 5] - t));
  assert.ok(latest < 45 * 63, 'Sprite updates reached the playfield at cycle ' + latest);
  const peak = Math.max(...ends.map((t, i) => t - starts[i]));
  console.log('Busy frames:', frames, 'peak', peak, 'cycles from music call to IRQ cleanup, latest sprite write at cycle', latest);
  for (let i = 1; i < frames; i++) {
    assert.ok(Math.abs(starts[i] - starts[i - 1] - 19656) <= 6, 'Missed PAL tick at frame ' + i);
  }
  assert.ok(peak < 19656 - 128, 'Insufficient time for IRQ entry and exit');
}

physics();
scoreSparkles();
busyFrames();
intro();
diskMusic();
diskTurnaround();
guideFire();
demoSequence();
leaderboardMusic();
gameplay();
