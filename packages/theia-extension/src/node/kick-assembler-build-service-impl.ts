import { modify, applyEdits } from 'jsonc-parser';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  PreferenceService
} from '@theia/core/lib/common/preferences';
import type { Disposable } from '@theia/core/lib/common/disposable';
import { inject, injectable } from '@theia/core/shared/inversify';
import {
  KickAssemblerWorkspaceBuildPlanner,
  findKickAssemblerBuildConfigurationPath,
  loadKickAssemblerBuildConfiguration,
  parseKickAssemblerTasks,
  pathToDocumentUri,
  resolveKickAssemblerBuildConfiguration,
  type KickAssemblerBuildConfiguration,
  type KickAssemblerBuildConfigurationEnvironment,
  type KickAssemblerBuildProgram,
  type CommodoreMachineLaunchConfiguration,
  type ResolvedKickAssemblerRunConfiguration
} from '@commodore-commander/language-support';

import type {
  KickAssemblerBuildClient,
  KickAssemblerBuildConfigurationRequest,
  KickAssemblerBuildEvent,
  KickAssemblerBuildExecutionResult,
  KickAssemblerBuildRequest,
  KickAssemblerBuildRequestResult,
  KickAssemblerRunBuildPolicy,
  KickAssemblerRunProgramRequest,
  KickAssemblerRunProgramSummary,
  KickAssemblerSetActiveProfileRequest,
  KickAssemblerWorkspaceBuildConfigurationSummary,
  KickAssemblerWorkspaceLookupConfiguration,
  KickAssemblerBuildService
} from '../common/kick-assembler-build-service';
import {
  createKickAssemblerProgramInvocation,
  getBundledKickAssemblerJarPath,
  runKickAssemblerProgram
} from './kick-assembler-build-runner';
import {
  getCommodoreCommanderToolPreferences
} from '../common/commodore-commander-tool-preferences';
import { observeRpcClientClose } from './rpc-client-lifecycle';


interface SelectedRunProgram {
  program: KickAssemblerBuildProgram;
  run?: ResolvedKickAssemblerRunConfiguration;
}

@injectable()
export class KickAssemblerBuildServiceImpl implements KickAssemblerBuildService {
  @inject(PreferenceService)
  protected readonly preferenceService!: PreferenceService;

  private readonly planner = new KickAssemblerWorkspaceBuildPlanner();
  private client: KickAssemblerBuildClient | undefined;
  private clientConnectionCloseListener: Disposable | undefined;
  private pendingRequest: KickAssemblerBuildRequest | undefined;
  private drainLoop: Promise<void> | undefined;
  private readonly activeProfiles = new Map<string, string>();
  private buildConfigurationMutation: Promise<void> = Promise.resolve();

  dispose(): void {
    this.pendingRequest = undefined;
    this.clientConnectionCloseListener?.dispose();
    this.clientConnectionCloseListener = undefined;
    this.client = undefined;
  }

  setClient(client: KickAssemblerBuildClient | undefined): void {
    this.clientConnectionCloseListener?.dispose();
    this.clientConnectionCloseListener = undefined;
    this.client = client;
    this.clientConnectionCloseListener = observeRpcClientClose(
      client,
      (closedClient) => {
        if (this.client === closedClient) {
          this.clientConnectionCloseListener?.dispose();
          this.clientConnectionCloseListener = undefined;
          this.client = undefined;
        }
      }
    );
  }

  async build(
    request: KickAssemblerBuildRequest
  ): Promise<KickAssemblerBuildRequestResult> {
    const queued = Boolean(this.drainLoop);
    this.pendingRequest = request;

    if (queued) {
      this.emit({
        type: 'build-queued',
        workspaceRootUri: request.workspaceRootUri,
        resourceUri: request.resourceUri
      });
    }

    this.ensureDrainLoop();
    return { queued };
  }

  async buildAndWait(
    request: KickAssemblerBuildRequest
  ): Promise<KickAssemblerBuildExecutionResult> {
    const queued = Boolean(this.drainLoop);
    if (queued) {
      this.emit({
        type: 'build-queued',
        workspaceRootUri: request.workspaceRootUri,
        resourceUri: request.resourceUri
      });
    }
    while (this.drainLoop) {
      await this.drainLoop;
    }

    const result = await this.executeBuild(request);
    return {
      queued,
      succeeded: result.succeeded,
      builtProgramUris: result.builtProgramUris
    };
  }

  async getWorkspaceBuildConfiguration(
    request: KickAssemblerBuildConfigurationRequest
  ): Promise<KickAssemblerWorkspaceBuildConfigurationSummary> {
    return this.ensureWorkspaceBuildConfiguration(request);
  }

  async getWorkspaceLookupConfiguration(
    request: KickAssemblerBuildConfigurationRequest
  ): Promise<KickAssemblerWorkspaceLookupConfiguration> {
    const configuration = await loadKickAssemblerBuildConfiguration(fileURLToPath(request.workspaceRootUri), {
      profileName: this.activeProfiles.get(fileURLToPath(request.workspaceRootUri)),
      environment: await this.getBuildEnvironment(request.resourceUri ?? request.workspaceRootUri)
    });
    return {
      libraryRootUris: configuration.defaults.libraryRootPaths.map(pathToDocumentUri),
      programs: configuration.programs.map(program => ({ entryUri: pathToDocumentUri(program.entryPath),
        libraryRootUris: program.libraryRootPaths.map(pathToDocumentUri) }))
    };
  }

  async getRunProgram(
    request: KickAssemblerRunProgramRequest
  ): Promise<KickAssemblerRunProgramSummary> {
    if (request.runName && request.programName) {
      throw new Error('Specify either runName or programName, not both.');
    }

    const workspaceRootPath = fileURLToPath(request.workspaceRootUri);
    const changedPath = request.resourceUri
      ? fileURLToPath(request.resourceUri)
      : undefined;
    const environment = await this.getBuildEnvironment(
      request.resourceUri ?? request.workspaceRootUri
    );
    const activeProfileName =
      request.profileName ?? this.activeProfiles.get(workspaceRootPath);
    let configuration = await loadKickAssemblerBuildConfiguration(
      workspaceRootPath,
      {
        defaultKickAssemblerJar: getBundledKickAssemblerJarPath(),
        environment,
        profileName: activeProfileName
      }
    );
    let selectedRun = request.runName
      ? selectNamedRun(configuration.runs, request.runName)
      : undefined;
    if (request.runName && !selectedRun) {
      throw new Error(`Unknown Kick Assembler run "${request.runName}".`);
    }
    const selectedProfileName = selectedRun?.profileName ?? activeProfileName ?? configuration.defaultProfileName;
    const selectedProgramName = selectedRun?.programName ?? request.programName;
    if (selectedProfileName !== configuration.defaultProfileName) {
      configuration = await loadKickAssemblerBuildConfiguration(
        workspaceRootPath,
        {
          defaultKickAssemblerJar: getBundledKickAssemblerJarPath(),
          environment,
          profileName: selectedProfileName
        }
      );
      selectedRun = request.runName
        ? selectNamedRun(configuration.runs, request.runName)
        : undefined;
      if (request.runName && !selectedRun) {
        throw new Error(`Unknown Kick Assembler run "${request.runName}".`);
      }
    }
    const plan = await this.planner.planWorkspaceBuild(
      workspaceRootPath,
      changedPath,
      {
        configuration,
        profileName: selectedProfileName,
        ...(selectedProgramName ? { programNames: [selectedProgramName] } : {})
      }
    );
    const selected = selectRunProgram(
      plan.programs,
      plan.affectedPrograms,
      changedPath,
      selectedRun
    );
    if (!selected) {
      throw new Error(`No runnable Kick Assembler program found under ${workspaceRootPath}.`);
    }
    const { program } = selected;

    const runProgramPath =
      selected.run?.runProgramPath ?? await this.resolveRunProgramPath(program);
    const buildPolicy: KickAssemblerRunBuildPolicy =
      selected.run?.build ?? 'ifStale';
    const buildState = await this.getProgramBuildRequirement(
      program,
      runProgramPath,
      configuration.configPath,
      buildPolicy
    );
    const machineConfiguration = selected.run?.machine ?? program.machine;

    return {
      name: selected.run?.name ?? program.name,
      programName: program.name,
      ...(selected.run ? { runName: selected.run.name } : {}),
      ...(selectedProfileName ? { profileName: selectedProfileName } : {}),
      machine: formatMachineConfiguration(machineConfiguration),
      ...(machineConfiguration ? { machineConfiguration } : {}),
      entryUri: program.entryUri,
      outputDirectoryUri: pathToDocumentUri(program.outputDirectoryPath),
      runProgramUri: pathToDocumentUri(runProgramPath),
      buildRequired: buildState.required,
      buildPolicy,
      ...(buildState.reason ? { buildReason: buildState.reason } : {})
    };
  }

  async setActiveBuildProfile(
    request: KickAssemblerSetActiveProfileRequest
  ): Promise<KickAssemblerWorkspaceBuildConfigurationSummary> {
    return this.ensureWorkspaceBuildConfiguration(request, {
      profileName: request.profileName
    });
  }

  private ensureDrainLoop(): void {
    if (this.drainLoop) {
      return;
    }

    this.drainLoop = (async () => {
      try {
        while (this.pendingRequest) {
          const request = this.pendingRequest;
          this.pendingRequest = undefined;
          await this.executeBuild(request);
        }
      } finally {
        this.drainLoop = undefined;
        if (this.pendingRequest) {
          this.ensureDrainLoop();
        }
      }
    })();
  }

  private async executeBuild(
    request: KickAssemblerBuildRequest
  ): Promise<Omit<KickAssemblerBuildExecutionResult, 'queued'>> {
    const buildId = randomUUID();
    const startedAt = Date.now();
    const builtProgramUris: string[] = [];

    try {
      const workspaceRootPath = fileURLToPath(request.workspaceRootUri);
      const changedPath = request.resourceUri
        ? fileURLToPath(request.resourceUri)
        : undefined;
      const activeProfileName =
        request.profileName ?? this.activeProfiles.get(workspaceRootPath);
      const environment = await this.getBuildEnvironment(
        request.resourceUri ?? request.workspaceRootUri
      );
      const configuration = await loadKickAssemblerBuildConfiguration(
        workspaceRootPath,
        {
          defaultKickAssemblerJar: getBundledKickAssemblerJarPath(),
          environment,
          profileName: activeProfileName
        }
      );
      const plan = await this.planner.planWorkspaceBuild(
        workspaceRootPath,
        changedPath,
        {
          configuration,
          profileName: activeProfileName,
          programNames: request.programNames
        }
      );
      const programs = plan.affectedPrograms;

      this.emit({
        type: 'build-started',
        buildId,
        workspaceRootUri: request.workspaceRootUri,
        resourceUri: request.resourceUri,
        programCount: programs.length,
        startedAt: new Date(startedAt).toISOString()
      });

      if (programs.length === 0) {
        this.emitOutput(
          buildId,
          'system',
          `No Kick Assembler programs selected under ${workspaceRootPath}.\n`
        );
        this.emit({
          type: 'build-finished',
          buildId,
          succeeded: true,
          durationMs: Date.now() - startedAt,
          programCount: 0,
          builtProgramUris
        });
        return {
          succeeded: true,
          builtProgramUris
        };
      }

      if (configuration.configPath) {
        this.emitOutput(
          buildId,
          'system',
          `Using Kick Assembler build config ${configuration.configPath}\n`
        );
      }
      if (configuration.defaultProfileName) {
        this.emitOutput(
          buildId,
          'system',
          `Using Kick Assembler build profile ${configuration.defaultProfileName}\n`
        );
      }

      let succeeded = true;
      for (const program of programs) {
        builtProgramUris.push(program.entryUri);
        const invocation = createKickAssemblerProgramInvocation(program);

        this.emit({
          type: 'program-started',
          buildId,
          programName: program.name,
          ...(program.profileName ? { profileName: program.profileName } : {}),
          entryUri: program.entryUri,
          command: invocation.command,
          args: invocation.args,
          cwd: invocation.cwd,
          outputDirectoryUri: pathToDocumentUri(program.outputDirectoryPath)
        });
        this.emitOutput(
          buildId,
          'system',
          `$ ${renderCommand(invocation.command, invocation.args)}\n`
        );

        const programStartTime = Date.now();
        const result = await runKickAssemblerProgram(program, {
          onOutput: (stream, chunk) => this.emitOutput(buildId, stream, chunk)
        });
        succeeded &&= result.succeeded;
        this.emit({
          type: 'program-finished',
          buildId,
          programName: program.name,
          ...(program.profileName ? { profileName: program.profileName } : {}),
          entryUri: program.entryUri,
          succeeded: result.succeeded,
          exitCode: result.exitCode,
          durationMs: Date.now() - programStartTime
        });
      }

      this.emit({
        type: 'build-finished',
        buildId,
        succeeded,
        durationMs: Date.now() - startedAt,
        programCount: programs.length,
        builtProgramUris
      });
      return {
        succeeded,
        builtProgramUris
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown build failure.';
      this.emit({
        type: 'build-started',
        buildId,
        workspaceRootUri: request.workspaceRootUri,
        resourceUri: request.resourceUri,
        programCount: 0,
        startedAt: new Date(startedAt).toISOString()
      });
      this.emitOutput(buildId, 'system', `Build setup failed: ${message}\n`);
      this.emit({
        type: 'build-finished',
        buildId,
        succeeded: false,
        durationMs: Date.now() - startedAt,
        programCount: 0,
        builtProgramUris
      });
      return {
        succeeded: false,
        builtProgramUris
      };
    }
  }

  private async ensureWorkspaceBuildConfiguration(
    request: KickAssemblerBuildConfigurationRequest,
    options: { profileName?: string } = {}
  ): Promise<KickAssemblerWorkspaceBuildConfigurationSummary> {
    const mutation = this.buildConfigurationMutation.then(
      () => this.doEnsureWorkspaceBuildConfiguration(request, options),
      () => this.doEnsureWorkspaceBuildConfiguration(request, options)
    );
    this.buildConfigurationMutation = mutation.then(
      () => undefined,
      () => undefined
    );
    return mutation;
  }

  private async doEnsureWorkspaceBuildConfiguration(
    request: KickAssemblerBuildConfigurationRequest,
    options: { profileName?: string }
  ): Promise<KickAssemblerWorkspaceBuildConfigurationSummary> {
    const workspaceRootPath = fileURLToPath(request.workspaceRootUri);
    const changedPath = request.resourceUri
      ? fileURLToPath(request.resourceUri)
      : undefined;
    const existing = await findKickAssemblerBuildConfigurationPath(workspaceRootPath);
    const configPath = existing ?? path.join(workspaceRootPath, '.theia', 'tasks.json');
    let text = existing ? await readFile(configPath, 'utf8') : '{"version":"2.0.0","tasks":[]}';
    let configuration = parseKickAssemblerTasks(text, configPath);
    const requested = options.profileName?.trim();
    const createProfile = requested && !configuration.profiles?.[requested];
    if (createProfile) {
      const task = {
        type: 'commodore-kickassembler-build', task: 'build', profileName: requested,
        label: `Build workspace (${requested})`, group: 'build'
      };
      text = applyEdits(text, modify(text, ['tasks', -1], task, {
        formattingOptions: { tabSize: 2, insertSpaces: true }
      }));
      configuration = parseKickAssemblerTasks(text, configPath);
      await mkdir(path.dirname(configPath), { recursive: true });
      await writeFile(configPath, text, 'utf8');
    }
    if (requested) this.activeProfiles.set(workspaceRootPath, requested);
    const active = this.activeProfiles.get(workspaceRootPath);
    if (active && !configuration.profiles?.[active]) this.activeProfiles.delete(workspaceRootPath);
    return this.toWorkspaceBuildConfigurationSummary(
      workspaceRootPath, configPath, configuration, !existing && !!createProfile,
      this.activeProfiles.get(workspaceRootPath) ?? configuration.defaultProfile ?? 'debug', changedPath
    );
  }

  private async inferProgramFileName(
    entryPath: string,
    programName: string
  ): Promise<string> {
    try {
      const sourceText = await readFile(entryPath, 'utf8');
      const fileName = inferKickAssemblerFileDirectiveName(sourceText);
      if (fileName) {
        return fileName;
      }
    } catch {
      // Program creation should still work when the source is temporarily missing.
    }

    return `${programName}.prg`;
  }

  private async resolveRunProgramPath(
    program: KickAssemblerBuildProgram
  ): Promise<string> {
    if (program.runProgramPath) {
      return program.runProgramPath;
    }

    return path.join(
      program.outputDirectoryPath,
      await this.inferProgramFileName(program.entryPath, path.parse(program.entryPath).name)
    );
  }

  private async getProgramBuildRequirement(
    program: KickAssemblerBuildProgram,
    runProgramPath: string,
    configPath: string | undefined,
    buildPolicy: KickAssemblerRunBuildPolicy = 'ifStale'
  ): Promise<{ required: boolean; reason?: string }> {
    if (buildPolicy === 'always') {
      return {
        required: true,
        reason: 'run policy requires assembly'
      };
    }
    if (buildPolicy === 'never') {
      return { required: false };
    }

    const outputMtime = await fileMtimeMs(runProgramPath);
    if (outputMtime === undefined) {
      return {
        required: true,
        reason: `${path.basename(runProgramPath)} is missing`
      };
    }

    const inputPaths = [
      program.entryPath,
      ...program.dependencyPaths,
      ...(configPath ? [configPath] : [])
    ];
    for (const inputPath of inputPaths) {
      const inputMtime = await fileMtimeMs(inputPath);
      if (inputMtime !== undefined && inputMtime > outputMtime) {
        return {
          required: true,
          reason: `${path.basename(inputPath)} changed`
        };
      }
    }

    for (const generatedAssetPath of program.generatedAssetPaths) {
      const inputMtime = await latestPathMtimeMs(generatedAssetPath);
      if (inputMtime !== undefined && inputMtime > outputMtime) {
        return {
          required: true,
          reason: `${path.basename(generatedAssetPath)} changed`
        };
      }
    }

    return { required: false };
  }

  private async toWorkspaceBuildConfigurationSummary(
    workspaceRootPath: string,
    configPath: string,
    configuration: KickAssemblerBuildConfiguration,
    created: boolean,
    activeProfileName: string,
    changedPath: string | undefined
  ): Promise<KickAssemblerWorkspaceBuildConfigurationSummary> {
    const profiles = configuration.profiles ?? {};
    const profileNames = Object.keys(profiles).sort();
    const resolvedConfiguration = resolveKickAssemblerBuildConfiguration(
      workspaceRootPath,
      configuration,
      {
        configPath,
        defaultKickAssemblerJar: getBundledKickAssemblerJarPath(),
        environment: await this.getBuildEnvironment(
          pathToDocumentUri(workspaceRootPath)
        ),
        profileName: activeProfileName
      }
    );
    const plan = await this.planner.planWorkspaceBuild(
      workspaceRootPath,
      changedPath,
      {
        configuration: resolvedConfiguration,
        profileName: activeProfileName
      }
    );
    const tasksByProgram = new Map(configuration.programs?.map(program => [program.name, program.taskIdentity]));
    const programsByName = new Map(
      plan.programs.map((program) => [program.name, program])
    );
    const programSummaries = await Promise.all(
      plan.programs.map(async (program) => ({
        name: program.name,
        entryUri: program.entryUri,
        outputDirectoryUri: pathToDocumentUri(program.outputDirectoryPath),
        runProgramUri: pathToDocumentUri(
          await this.resolveRunProgramPath(program)
        ),
        taskIdentity: tasksByProgram.get(program.name),
        isConfigured: tasksByProgram.has(program.name),
        machine: formatMachineConfiguration(program.machine),
        ...(program.machine ? { machineConfiguration: program.machine } : {}),
        ...(program.profileName ? { profileName: program.profileName } : {})
      }))
    );
    const runSummaries = await Promise.all(
      resolvedConfiguration.runs.map(async (run) => {
        const program = programsByName.get(run.programName);
        const runProgramPath =
          run.runProgramPath ??
          (program ? await this.resolveRunProgramPath(program) : undefined);
        const machineConfiguration = run.machine ?? program?.machine;

        return {
          name: run.name,
          programName: run.programName,
          build: run.build,
          ...(runProgramPath
            ? { runProgramUri: pathToDocumentUri(runProgramPath) }
            : {}),
          machine: formatMachineConfiguration(machineConfiguration),
          ...(machineConfiguration ? { machineConfiguration } : {}),
          ...(run.profileName ? { profileName: run.profileName } : {})
        };
      })
    );

    return {
      workspaceRootUri: pathToDocumentUri(workspaceRootPath),
      configUri: pathToDocumentUri(configPath),
      activeProfileName,
      profiles: profileNames.map((profileName) => ({
        taskIdentity: profiles[profileName]?.taskIdentity,
        name: profileName,
        isActive: profileName === activeProfileName,
        isDefault: profileName === configuration.defaultProfile
      })),
      programs: programSummaries,
      runs: runSummaries,
      created
    };
  }

  private emitOutput(
    buildId: string,
    stream: 'stdout' | 'stderr' | 'system',
    chunk: string
  ): void {
    this.emit({
      type: 'output',
      buildId,
      stream,
      chunk
    });
  }

  private emit(event: KickAssemblerBuildEvent): void {
    this.client?.onBuildEvent(event);
  }

  private async getBuildEnvironment(
    resourceUri?: string
  ): Promise<KickAssemblerBuildConfigurationEnvironment> {
    await this.preferenceService.ready;
    const environment: KickAssemblerBuildConfigurationEnvironment = {
      ...process.env
    };
    const javaRuntime = getCommodoreCommanderToolPreferences(
      this.preferenceService,
      resourceUri
    ).javaRuntime;
    if (javaRuntime && !environment.COMMODORE_COMMANDER_JAVA_RUNTIME) {
      environment.COMMODORE_COMMANDER_JAVA_RUNTIME = javaRuntime;
    }
    return environment;
  }
}

function formatMachineConfiguration(
  machine: CommodoreMachineLaunchConfiguration | undefined
): string {
  if (!machine) {
    return 'default';
  }
  const parts: string[] = [machine.profile];
  if (machine.model) {
    parts.push(machine.model);
  }
  if (machine.viceArgs && machine.viceArgs.length > 0) {
    parts.push(machine.viceArgs.join(' '));
  }
  return parts.join(' / ');
}

function selectNamedRun(
  runs: readonly ResolvedKickAssemblerRunConfiguration[],
  runName: string
): ResolvedKickAssemblerRunConfiguration | undefined {
  return runs.find((run) => run.name === runName);
}

function selectRunProgram(
  programs: readonly KickAssemblerBuildProgram[],
  affectedPrograms: readonly KickAssemblerBuildProgram[],
  changedPath: string | undefined,
  run: ResolvedKickAssemblerRunConfiguration | undefined
): SelectedRunProgram | undefined {
  if (run) {
    const program = programs.find((entry) => entry.name === run.programName);
    return program ? { program, run } : undefined;
  }

  const candidates = affectedPrograms.length > 0 ? affectedPrograms : programs;
  if (candidates.length === 0) {
    return undefined;
  }

  if (changedPath) {
    const normalizedChangedPath = path.resolve(changedPath);
    const program =
      candidates.find((entry) => entry.entryPath === normalizedChangedPath) ??
      candidates.find((entry) =>
        entry.dependencyPaths.includes(normalizedChangedPath)
      ) ??
      candidates[0];
    return program ? { program } : undefined;
  }

  const program = candidates[0];
  return program ? { program } : undefined;
}

function inferKickAssemblerFileDirectiveName(sourceText: string): string | undefined {
  const match = /^\s*\.file\s*\[[^\]]*\bname\s*=\s*(?:"([^"]+)"|'([^']+)')/gimu
    .exec(sourceText);
  const rawName = match?.[1] ?? match?.[2];
  if (!rawName) {
    return undefined;
  }

  return rawName.replace(/^[/\\]+/u, '');
}

async function fileMtimeMs(candidate: string): Promise<number | undefined> {
  try {
    const stats = await stat(candidate);
    return stats.isFile() ? stats.mtimeMs : undefined;
  } catch {
    return undefined;
  }
}

async function latestPathMtimeMs(candidate: string): Promise<number | undefined> {
  try {
    const stats = await stat(candidate);
    if (stats.isFile()) {
      return stats.mtimeMs;
    }
    if (!stats.isDirectory()) {
      return undefined;
    }

    let latest = stats.mtimeMs;
    for (const entry of await readdir(candidate, { withFileTypes: true })) {
      const childLatest = await latestPathMtimeMs(path.join(candidate, entry.name));
      if (childLatest !== undefined) {
        latest = Math.max(latest, childLatest);
      }
    }
    return latest;
  } catch {
    return undefined;
  }
}

function renderCommand(command: string, args: readonly string[]): string {
  return [command, ...args]
    .map((segment) =>
      /\s/u.test(segment) ? JSON.stringify(segment) : segment
    )
    .join(' ');
}
