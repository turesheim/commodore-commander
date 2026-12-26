// Opt-in only. Starting streams redirects receivers and disables debug streaming.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createSocket } = require('node:dgram');
const { once } = require('node:events');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { isIPv4 } = require('node:net');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const appDir = resolve(__dirname, '../../applications/electron');
const main = join(appDir, 'lib/backend/electron-main.js');

async function checkPorts(host, local, phase) {
  const sockets = [];
  let received = 0;
  try {
    for (const port of [11000, 11001]) {
      const socket = createSocket('udp4');
      sockets.push(socket);
      socket.on('message', (_, remote) => { if (remote.address === host) received++; });
      socket.bind(port, local);
      await once(socket, 'listening');
    }
    await wait(1000);
    assert.equal(received, 0, `Unexpected stream packets ${phase}. Check the device.`);
    console.log(`Monitor check: both ports available and quiet ${phase}`);
  } finally {
    for (const socket of sockets) socket.close();
  }
}

async function launch() {
  const [, , flag, host] = process.argv;
  if (flag !== '--reserved-device' || !isIPv4(host) || process.argv.length !== 4) {
    throw new Error('Usage: node tools/ultimate/monitor-smoke.cjs --reserved-device DEVICE_IPV4');
  }
  const route = createSocket('udp4');
  let local;
  try {
    route.connect(11000, host);
    await once(route, 'connect');
    local = route.address().address;
  } finally {
    route.close();
  }
  await checkPorts(host, local, 'before startup');
  const dir = await mkdtemp(join(tmpdir(), 'cc-monitor-'));
  try {
    const config = join(dir, 'config');
    const workspace = join(dir, 'workspace');
    await mkdir(config);
    await mkdir(workspace);
    await writeFile(join(config, 'settings.json'), JSON.stringify({
      'commodoreCommander.ultimate.devices': [{ id: 'test', name: 'Monitor test', host }]
    }));
    const child = spawn(require('electron'), [
      '--mute-audio', '--user-data-dir=' + join(dir, 'profile'), __filename, workspace
    ], {
      cwd: appDir, stdio: 'inherit',
      env: { ...process.env, THEIA_CONFIG_DIR: config, CC_TEST_HOST: host, CC_TEST_LOCAL: local }
    });
    const [code, signal] = await once(child, 'exit');
    await checkPorts(host, local, 'after exit');
    assert.equal(code, 0, 'Electron test failed: ' + (signal ?? code));
    assert.equal(require('node:fs').existsSync(join(config, 'passed')), true, 'Monitor test did not finish');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function until(read, timeout = 5000) {
  const deadline = performance.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await wait(50);
  } while (performance.now() < deadline);
  throw new Error('Timed out waiting for the machine view or live frames. Check the device and UDP ports.');
}

async function exercise(app, BrowserWindow) {
  const selector = 'select[aria-label="Active Commodore machine"]';
  const win = await until(async () => {
    for (const window of BrowserWindow.getAllWindows()) {
      const ready = await window.webContents.executeJavaScript(
        `!!document.querySelector('${selector} option[value="ultimate:test"]')`
      ).catch(() => false);
      if (ready) return window;
    }
  }, 30000);
  const run = script => win.webContents.executeJavaScript(script, true);
  await run('window.__commodoreCommanderScreenCaptureApi.openEmulatorView()');
  async function select(id) {
    await run(`{
      const el = document.querySelector('${selector}');
      el.value = '${id}';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }`);
    await until(() => run(`document.querySelector('${selector}').value === '${id}' &&
      !!document.querySelector('${id === 'c64' ? '.cc-machine-vice-screen' : '[aria-label="C64 Ultimate video"]'}')`));
  }
  const click = label => run(`[...document.querySelectorAll('.cc-machine-profile button')]
    .find(b => b.textContent.trim() === '${label}').click()`);
  async function start() {
    const before = performance.now();
    await click('Start monitoring');
    await until(() => run(`(() => {
      const canvas = document.querySelector('[aria-label="C64 Ultimate video"]');
      return canvas?.clientWidth && canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255;
    })()`));
    console.log('Monitor check: click to drawn frame (ms)', Math.round(performance.now() - before));
  }
  async function sample(phase, seconds) {
    app.getAppMetrics();
    for (let i = 0; i < seconds; i++) {
      await wait(1000);
      const metrics = app.getAppMetrics();
      const stats = await run(`document.querySelector('.cc-machine-profile').lastElementChild.innerText`);
      if (phase !== 'idle' && i > 0) assert.match(stats, /[1-9]\d* FPS/);
      console.log('Monitor sample', JSON.stringify({
        phase, stats, cpuPercent: metrics.reduce((n, m) => n + m.cpu.percentCPUUsage, 0),
        workingSetMiB: metrics.reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024
      }));
    }
  }

  await select('ultimate:test');
  await sample('idle', 3);
  await start();
  await sample('live', 8);
  await click('Mute');
  await until(() => run(`document.querySelector('[aria-label="Mute monitor audio"]').ariaPressed === 'true'`));
  await sample('muted', 3);
  await click('Unmute');
  await until(() => run(`document.querySelector('[aria-label="Mute monitor audio"]').ariaPressed === 'false'`));
  await sample('unmuted', 6);
  await select('c64');
  await wait(1200);
  await checkPorts(process.env.CC_TEST_HOST, process.env.CC_TEST_LOCAL, 'after switching');
  await select('ultimate:test');
  await start();
  await sample('restarted', 4);
  await writeFile(join(process.env.THEIA_CONFIG_DIR, 'passed'), '');
  // Quit while streaming to exercise the product's normal shutdown path.
}

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron');
  process.argv[process.argv.indexOf(__filename)] = main;
  require(main);
  app.whenReady().then(() => exercise(app, BrowserWindow)).catch(console.error).finally(() => app.quit());
} else {
  launch().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
