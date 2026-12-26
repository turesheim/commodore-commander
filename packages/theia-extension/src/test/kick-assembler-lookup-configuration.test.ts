import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { KickAssemblerBuildServiceImpl } from '../node/kick-assembler-build-service-impl';

test('editor configuration reads never create or rewrite build settings and reuse profile library paths', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'cc-lookup-config-'));
  const service = new KickAssemblerBuildServiceImpl();
  // Isolate this test from user/CI environment overrides and preference setup.
  Object.assign(service, { getBuildEnvironment: async () => ({}) });
  const request = { workspaceRootUri: pathToFileURL(temp).toString() };
  try {
    const empty = await service.getWorkspaceLookupConfiguration(request);
    assert.deepEqual(empty.programs, []);
    assert.deepEqual(empty.libraryRootUris, [pathToFileURL(path.join(temp, 'library')).toString()]);
    assert.deepEqual(await readdir(temp), []);
    const source = path.join(temp, 'main.asm');
    await writeFile(source, '* = $0801\nrts\n');
    const summary = await service.getWorkspaceBuildConfiguration(request);
    assert.equal(summary.programs[0]?.name, 'main');
    const run = await service.getRunProgram({ ...request, resourceUri: pathToFileURL(source).toString() });
    assert.equal(run.runProgramUri, pathToFileURL(path.join(temp, 'out/main.prg')).toString());
    assert.deepEqual(await readdir(temp), ['main.asm']);
    const task = { type: 'commodore-kickassembler-build', task: 'build' };
    const config = JSON.stringify({ tasks: [
      { ...task, label: 'Workspace', libraryRoots: ['profile-lib'] },
      { ...task, label: 'Game', programName: 'main', libraryRoots: ['../vendor'] },
      { ...task, label: 'Other', programName: 'other' }
    ] });
    await mkdir(path.join(temp, '.theia'));
    const file = path.join(temp, '.theia', 'tasks.json');
    await writeFile(file, config);
    const settings = await service.getWorkspaceLookupConfiguration(request);
    assert.deepEqual(settings.libraryRootUris, [pathToFileURL(path.join(temp, 'profile-lib')).toString()]);
    assert.deepEqual(settings.programs[0]!.libraryRootUris, [pathToFileURL(path.resolve(temp, '../vendor')).toString()]);
    assert.deepEqual(settings.programs[1]!.libraryRootUris, settings.libraryRootUris);
    assert.equal(await readFile(file, 'utf8'), config);
  } finally { service.dispose(); await rm(temp, { recursive: true, force: true }); }
});

test('creating a profile preserves unrelated tasks and selecting profiles leaves the file unchanged', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'cc-profile-'));
  const service = new KickAssemblerBuildServiceImpl();
  Object.assign(service, { getBuildEnvironment: async () => ({}) });
  const request = { workspaceRootUri: pathToFileURL(temp).toString() };
  try {
    await mkdir(path.join(temp, '.theia'));
    const file = path.join(temp, '.theia', 'tasks.json');
    await writeFile(file, `{
      // Keep this comment
      "tasks": [{"label":"lint","type":"shell","command":"lint"}]
    }`);
    const result = await service.setActiveBuildProfile({ ...request, profileName: 'release' });
    assert.equal(result.activeProfileName, 'release');
    const text = await readFile(file, 'utf8');
    assert.match(text, /Keep this comment/);
    assert.match(text, /"lint"/);
    assert.match(text, /commodore-kickassembler-build/);
    await service.setActiveBuildProfile({ ...request, profileName: 'debug' });
    assert.equal(await readFile(file, 'utf8'), text);
  } finally { service.dispose(); await rm(temp, { recursive: true, force: true }); }
});
