#!/usr/bin/env node
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = createRequire(path.join(root, 'applications/electron/package.json'));
const WebSocket = load('ws');
const outputDir = path.join(root, 'test-results/theia-ui-e2e/language-navigation');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await check();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out after ${timeout} ms`);
}
async function main() {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'cc-language-navigation-')));
  const workspace = path.join(temp, 'workspace');
  const mainPath = path.join(workspace, 'main.asm');
  const library = path.join(temp, 'library');
  const libraryPath = path.join(library, 'lib/target.asm');
  await fs.mkdir(path.join(library, 'lib'), { recursive: true });
  await fs.mkdir(path.join(workspace, '.theia'), { recursive: true });
  await fs.mkdir(path.join(temp, 'config'));
  await fs.mkdir(outputDir, { recursive: true });
  const source = [
    '*=$1000', '#import "lib/target.asm"', '.namespace Game {', 'First: {', 'loop:',
    '  bne loop // first', '}', 'Second: {', 'loop:', '  bne loop // second', '}', '}',
    '  jsr Library.Target', '  jsr Game.First.loop', '!again:', '  nop',
    '  jmp !again-', '  jmp !again++', '!again:', '  nop', '!again:', '  rts',
    '  jmp !++', '!:', '  nop', '!:', '  rts',
    '  jmp !cross+', '#import "lib/directions.asm"', '  jmp !cross-',
    '.namespace ImportCaller {', '#import "lib/global.asm"', 'After:', '  jsr After', '}', '  jsr Imported'
  ].join('\n');
  await fs.writeFile(mainPath, source);
  const spritesPath = path.join(workspace, 'assets.asm');
  await fs.mkdir(path.join(workspace, 'art'));
  await fs.writeFile(path.join(workspace, 'art/ship.sprite'), JSON.stringify({
    format: 'commodore-commander.sprite', version: 1, data: '00'.repeat(64)
  }));
  await fs.writeFile(spritesPath, [
    '.plugin "net.resheim.cc.kickass.CCSprite"', '*=$2000', 'CCSprite("art/ship.sprite")', 'lda #%10101010', 'sta $d020'
  ].join('\n'));
  await fs.writeFile(libraryPath, '// Distinct navigation target\n.filenamespace Library\nTarget:\n  rts\n  jsr Game.Second.loop\n');
  await fs.writeFile(path.join(library, 'lib/directions.asm'), '// Imported direction target\n!cross:\n  nop\n');
  await fs.writeFile(path.join(library, 'lib/global.asm'), '// Global import target\nImported:\n  rts\n');
  await fs.writeFile(path.join(workspace, 'unrelated.asm'), '.filenamespace Library\nTarget:\n  rts\n');
  await fs.mkdir(path.join(workspace, '.theia'), { recursive: true });
  await fs.writeFile(path.join(workspace, '.theia', 'tasks.json'), JSON.stringify({
    version: '2.0.0',
    tasks: [{ label: 'Build workspace', type: 'commodore-kickassembler-build', task: 'build', libraryRoots: ['../library'] },
      ...['main', 'unrelated'].map(programName => ({
        label: `Build ${programName}`, type: 'commodore-kickassembler-build', task: 'build', programName
      }))]
  }));
  let log = '', ws, exitResult;
  const child = spawn(load('electron'), [path.join(root, 'applications/electron/lib/backend/electron-main.js'), workspace,
    '--disable-gpu', ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '--no-cluster', '--remote-debugging-port=0', `--user-data-dir=${path.join(temp, 'user-data')}`], {
    cwd: path.join(root, 'applications/electron'), detached: true, env: { ...process.env,
      THEIA_CONFIG_DIR: path.join(temp, 'config'), THEIA_DISABLE_SECURITY_WARNINGS: 'true' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => { exitResult = { code, signal }; resolve(exitResult); });
  });
  const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }, 90000);
  try {
    const port = await until(() => {
      if (exitResult) throw new Error(`Electron exited: ${JSON.stringify(exitResult)}`);
      return log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    });
    const target = await until(async () => {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return pages.find(page => page.type === 'page' && page.url.includes('index.html'));
    });
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    let sequence = 0;
    const pending = new Map();
    ws.on('message', raw => {
      const response = JSON.parse(raw.toString());
      const waiter = pending.get(response.id);
      if (waiter) { pending.delete(response.id); clearTimeout(waiter.timer); waiter.resolve(response); }
    });
    async function send(method, params) {
      const id = ++sequence;
      const response = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
        pending.set(id, { resolve, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
      if (response.error) throw new Error(JSON.stringify(response.error));
      return response.result;
    }
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    const api = 'window.__commodoreCommanderScreenCaptureApi';
    await until(() => evaluate(`Boolean(${api}?.openSourceFile && ${api}?.showReferences && ${api}?.setEditorMarker)`));
    assert.equal(await evaluate(`${api}.openSourceFile(${JSON.stringify(mainPath)})`), true);
    async function capture(name) {
      await delay(120);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      await fs.writeFile(path.join(outputDir, name), Buffer.from(shot.data, 'base64'));
    }
    async function positionToken(needle, leaf, sourcePath) {
      assert.equal(await evaluate(`${api}.openSourceFile(${JSON.stringify(sourcePath)})`), true);
      assert.equal(await evaluate(`${api}.setEditorMarker(${JSON.stringify({ needle, offset: needle.indexOf(leaf) + 1 })})`), true);
      let lastPoint;
      const point = await until(async () => {
        const candidate = await evaluate(`(() => {
        for (const line of document.querySelectorAll('.monaco-editor .view-line')) {
          if (!line.textContent.replace(/\\u00a0/g, ' ').includes(${JSON.stringify(needle)})) continue;
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            const offset = node.textContent.indexOf(${JSON.stringify(leaf)});
            if (offset < 0) continue;
            const range = document.createRange();
            range.setStart(node, offset + 1); range.setEnd(node, offset + 2);
            const rect = range.getBoundingClientRect();
            const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
            if (document.elementFromPoint(x, y)?.closest('.view-line') !== line) return undefined;
            return { x, y };
          }
        }
        return undefined;
      })()`);
        // Monaco can still be scrolling after the marker API returns. Click
        // only a visible token whose screen coordinates have settled.
        const stable = candidate && lastPoint && Math.abs(candidate.x - lastPoint.x) < 0.5 &&
          Math.abs(candidate.y - lastPoint.y) < 0.5;
        lastPoint = candidate;
        return stable ? candidate : undefined;
      });
      return point;
    }
    async function clickSymbol(needle, leaf, linkedText, expectedLine, targetComment, sourcePath = mainPath) {
      const isAsset = expectedLine === undefined;
      if (isAsset) {
        // Monaco refreshes link decorations asynchronously after an edit.
        await until(() => evaluate(`Array.from(document.querySelectorAll('.detected-link')).some(link => link.textContent === ${JSON.stringify(linkedText)})`));
      }
      const point = await positionToken(needle, leaf, sourcePath);
      const selector = isAsset ? '.detected-link-active' : '.goto-definition-link';
      const mac = process.platform === 'darwin';
      // CDP modifier mask: Alt=1, Ctrl=2, Meta=4, Shift=8.
      const modifier = mac ? 4 : 2;
      const key = mac ? 'Meta' : 'Control';
      const code = mac ? 'MetaLeft' : 'ControlLeft';
      const windowsVirtualKeyCode = mac ? 91 : 17;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers: modifier });
      try {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, modifiers: modifier });
        try {
          await until(() => evaluate(`Array.from(document.querySelectorAll('${selector}')).some(link => link.textContent === ${JSON.stringify(linkedText)})`));
        } catch (error) {
          await capture('99-failure.png');
          console.error(await evaluate(`JSON.stringify({ links: Array.from(document.querySelectorAll('${selector}')).map(link => link.textContent), cursor: document.getElementById('status-bar-editor-status-cursor-position')?.textContent })`));
          throw error;
        }
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1, modifiers: modifier });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1, modifiers: modifier });
      } finally {
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers: 0 });
      }
      if (isAsset) {
        await until(() => evaluate(`Boolean(document.querySelector('.cc-sprite-editor')?.offsetWidth)`));
        console.log('Sprite link opened the native sprite editor.');
        return;
      }
      await until(() => evaluate(`document.getElementById('status-bar-editor-status-cursor-position')?.textContent.includes('Ln ${expectedLine},')`));
      if (targetComment) await until(() => evaluate(`Array.from(document.querySelectorAll('.monaco-editor .view-line')).some(line => line.textContent.replace(/\\u00a0/g, ' ').includes(${JSON.stringify(targetComment)}))`));
      console.log(`${mac ? 'CMD' : 'CTRL'}+click: ${needle} -> declaration line ${expectedLine}`);
    }
    await clickSymbol('jsr Library.Target', 'Target', 'Library.Target', 3, 'Distinct navigation target');
    await capture('01-cross-file-definition.png');
    await clickSymbol('jsr Game.Second.loop', 'loop', 'Game.Second.loop', 9, 'bne loop // second', libraryPath);
    await clickSymbol('bne loop // first', 'loop', 'loop', 5);
    await clickSymbol('bne loop // second', 'loop', 'loop', 9);
    await clickSymbol('jsr Game.First.loop', 'loop', 'Game.First.loop', 5);
    await capture('02-local-scope-definition.png');
    await clickSymbol('jmp !again-', '!again-', '!again-', 15);
    await clickSymbol('jmp !again++', '!again++', '!again++', 21);
    await clickSymbol('jmp !++', '!++', '!++', 26);
    await capture('03-directional-definition.png');
    await clickSymbol('jmp !cross+', '!cross+', '!cross+', 2, 'Imported direction target');
    await clickSymbol('jmp !cross-', '!cross-', '!cross-', 2, 'Imported direction target');
    await clickSymbol('jsr Imported', 'Imported', 'Imported', 2, 'Global import target');
    await clickSymbol('jsr After', 'After', 'After', 33);
    await capture('04-import-context-definition.png');
    assert.equal(await evaluate(`${api}.openSourceFile(${JSON.stringify(spritesPath)})`), true);
    const savedSource = await fs.readFile(spritesPath, 'utf8');
    const marker = { needle: 'CCSpr', offset: 5 };
    assert.equal(await evaluate(`${api}.setEditorSource("CCSpr", ${JSON.stringify(marker)})`), true);
    await evaluate(`${api}.runEditorAction('editor.action.triggerSuggest')`);
    const suggestion = label => until(() => evaluate(`Array.from(document.querySelectorAll('.suggest-widget .monaco-list-row')).some(el => el.textContent.includes(${JSON.stringify(label)}))`));
    const pressKey = async (key, windowsVirtualKeyCode) => {
      for (const type of ['keyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
      }
    };
    await suggestion('CCSprite');
    await pressKey('Enter', 13);
    await suggestion('art');
    await until(() => evaluate(`Array.from(document.querySelectorAll('.monaco-editor .view-line')).some(line => line.textContent === 'CCSprite("")')`));
    console.log('Sprite snippet opened path suggestions.');
    await pressKey('Escape', 27);
    assert.equal(await evaluate(`${api}.setEditorSource(${JSON.stringify(savedSource)})`), true);
    const number = await positionToken('lda #%10101010', '%10101010', spritesPath);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...number });
    await until(() => evaluate(`Array.from(document.querySelectorAll('.monaco-hover')).some(el => el.textContent.includes('170 = $AA = %10101010'))`));
    console.log('Binary immediate showed all three number formats.');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    const address = await positionToken('sta $d020', '$d020', spritesPath);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...address });
    await until(() => evaluate(`Array.from(document.querySelectorAll('.cc-reference-hover-content')).some(el => el.textContent.includes('53280 = $D020') && /border/i.test(el.textContent))`));
    console.log('Address conversion preserved the border register documentation.');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    const macro = await positionToken('CCSprite("art/ship.sprite")', 'CCSprite', spritesPath);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...macro });
    await until(() => evaluate(`Array.from(document.querySelectorAll('.monaco-hover')).some(el => el.textContent.includes('firstFrame'))`));
    console.log('Sprite macro hover showed the frame arguments.');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    assert.equal(await evaluate(`${api}.setEditorMarker({ needle: 'art/ship.sprite', offset: 4 })`), true);
    await evaluate(`${api}.runEditorAction('editor.action.triggerSuggest')`);
    await suggestion('ship.sprite');
    console.log('Sprite path suggested a file in the art directory.');
    await pressKey('Escape', 27);
    await clickSymbol('CCSprite("art/ship.sprite")', 'ship.sprite', 'art/ship.sprite', undefined, undefined, spritesPath);
    const screenPath = path.join(workspace, 'art/tiles.screen');
    const cells = Array.from({ length: 32 }, (_, i) => ({ character: i + 1, color: i % 16 }));
    await fs.writeFile(screenPath, JSON.stringify({
      format: 'commodore-commander.screen', version: 1, geometry: { columns: 8, rows: 4 }, cells
    }));
    assert.equal(await evaluate(`${api}.openSourceFile(${JSON.stringify(screenPath)})`), true);
    const canvas = `document.querySelector('canvas[aria-label="Commodore screen editor canvas"]')`;
    const outline = "document.querySelector('.cc-screen-editor .cc-screen-outline')";
    await until(() => evaluate(`${canvas}?.offsetWidth`));
    assert.equal(await evaluate(`getComputedStyle(${outline}).outlineWidth`), '1px');
    await until(() => evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches || ${outline}.getAnimations().length`));
    async function dragCells(from, to, modifiers = 0) {
      const rect = await evaluate(`(() => {
        const canvas = ${canvas};
        canvas.scrollIntoView({ block: 'center' });
        const { x, y, width } = canvas.getBoundingClientRect();
        return { x, y, step: width / (canvas.width / 8) };
      })()`);
      const point = ([x, y]) => ({ x: rect.x + (1.5 + x) * rect.step, y: rect.y + (1.5 + y) * rect.step });
      for (const type of ['mousePressed', 'mouseMoved', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, ...point(type === 'mousePressed' ? from : to),
          modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      }
    }
    await dragCells([0, 0], [1, 1], 8); // Shift-drag
    await until(() => evaluate(`${outline}.offsetWidth === 32 && ${outline}.offsetHeight === 32`));
    // Use the focused element and a private clipboard to leave the desktop clipboard intact.
    assert.equal(await evaluate(`(() => {
      const clipboardData = new DataTransfer();
      const dispatch = (target, type) => target.dispatchEvent(
        new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }));
      return document.activeElement === ${canvas} && !dispatch(document.activeElement, 'copy') &&
        !dispatch(document.body, 'paste');
    })()`), true);
    await until(() => evaluate("document.querySelector('.cc-screen-editor').textContent.includes('Drag to position copy')"));
    await dragCells([1, 1], [4, 2]);
    await until(() => evaluate(`${outline}.offsetLeft === 64 && ${outline}.offsetTop === 32`));
    await evaluate(`${api}.executeCommand('core.save', [])`);
    const expected = cells.slice();
    for (const index of [0, 1, 8, 9]) expected[index + 11] = cells[index];
    await until(async () => JSON.parse(await fs.readFile(screenPath, 'utf8')).cells[11].character === 1);
    assert.deepEqual(JSON.parse(await fs.readFile(screenPath, 'utf8')).cells, expected);
    console.log('Screen copy, paste and drag preserved source and destination colours.');
    console.log('Language navigation UI e2e passed: program graphs, external libraries, import scope/order, local and directional targets.');
  } finally {
    clearTimeout(timer);
    ws?.close();
    if (!exitResult) process.kill(-child.pid, 'SIGTERM');
    const shutdownTimer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 3000);
    await exited;
    clearTimeout(shutdownTimer);
    await fs.writeFile(path.join(outputDir, 'electron.log'), log);
    await fs.rm(temp, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
