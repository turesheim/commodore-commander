import { PreferenceService } from '@theia/core/lib/common/preferences';
import {
  COMMODORE_COMMANDER_VICE_LAUNCH_MODE_PREFERENCE,
  normalizeViceLaunchMode
} from '../common/commodore-commander-tool-preferences';
import { TaskService } from '@theia/task/lib/browser/task-service';
import { NavigatorContextMenu } from '@theia/navigator/lib/browser/navigator-contribution';
import { UltimateContribution } from './ultimate-contribution';
import { buildFreshProgram, selectUltimateProgram, ULTIMATE_TYPE } from '../common/ultimate-launch';
import { ApplicationShell } from '@theia/core/lib/browser';
import {
  CommandContribution,
  CommandRegistry, MenuContribution, MenuModelRegistry, SelectionService, UriSelection
} from '@theia/core/lib/common';
import { MessageService } from '@theia/core/lib/common/message-service';
import URI from '@theia/core/lib/common/uri';
import { DebugConfigurationManager } from '@theia/debug/lib/browser/debug-configuration-manager';
import { DebugCommands } from '@theia/debug/lib/browser/debug-frontend-application-contribution';
import { DebugSessionManager } from '@theia/debug/lib/browser/debug-session-manager';
import {
  DebugSessionOptions,
  type DebugConfigurationSessionOptions
} from '@theia/debug/lib/browser/debug-session-options';
import { EditorManager } from '@theia/editor/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import {
  COMMODORE_VICE_DEBUG_TYPE,
  type CommodoreViceDebugConfiguration
} from '../common/commodore-vice-debug';
import {
  KickAssemblerBuildService,
  type KickAssemblerBuildService as KickAssemblerBuildServiceProxy,
  type KickAssemblerRunProgramSummary
} from '../common/kick-assembler-build-service';
import {
  CommodoreMachineProfileSelectionService
} from './commodore-machine-profile-selection';
import { KickAssemblerBuilderContribution } from './kick-assembler-builder-contribution';
import { isKickAssemblerFileExtension } from './kick-assembler-file-associations';

const BUILD_AND_RUN = 'commodoreCommander.vice.buildAndRun';
const LAUNCH_JSON_SECTION = 'launch';
const TASKS_JSON_SECTION = 'tasks';
const DEFAULT_LAUNCH_VERSION = '0.2.0';
const DEFAULT_TASKS_VERSION = '2.0.0';

@injectable()
export class CommodoreViceLaunchConfigurationContribution
  implements CommandContribution, MenuContribution
{
  private launchingEmbedded = false;
  @inject(PreferenceService) protected readonly preferences!: PreferenceService;
  @inject(KickAssemblerBuilderContribution) protected readonly builder!: KickAssemblerBuilderContribution;
  @inject(UltimateContribution) protected readonly ultimate!: UltimateContribution;
  @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
  @inject(TaskService) protected readonly tasks!: TaskService;
  @inject(SelectionService) protected readonly selection!: SelectionService;

  @inject(EditorManager)
  protected readonly editorManager!: EditorManager;

  @inject(WorkspaceService)
  protected readonly workspaceService!: WorkspaceService;

  @inject(DebugConfigurationManager)
  protected readonly debugConfigurations!: DebugConfigurationManager;

  @inject(DebugSessionManager)
  protected readonly debugSessionManager!: DebugSessionManager;

  @inject(FileService)
  protected readonly fileService!: FileService;

  @inject(MessageService)
  protected readonly messageService!: MessageService;

  @inject(KickAssemblerBuildService)
  protected readonly buildService!: KickAssemblerBuildServiceProxy;

  @inject(CommodoreMachineProfileSelectionService)
  protected readonly machineProfileSelection!: CommodoreMachineProfileSelectionService;

  registerMenus(menus: MenuModelRegistry): void {
    menus.registerMenuAction(NavigatorContextMenu.NAVIGATION, {
      commandId: BUILD_AND_RUN, order: '1_emulator_build'
    });
    menus.registerMenuAction(NavigatorContextMenu.NAVIGATION, {
      commandId: 'commodoreCommander.ultimate.buildAndRun', order: '1_ultimate_build'
    });
  }

  registerCommands(commands: CommandRegistry): void {
    const source = (arg?: unknown) => {
      const uri = arg instanceof URI ? arg : UriSelection.getUri(this.selection.selection)
        ?? this.editorManager.currentEditor?.editor.uri;
      return uri?.scheme === 'file' && isKickAssemblerFileExtension(uri.path.ext) ? uri : undefined;
    };
    const entry = (arg?: unknown) => {
      const uri = source(arg);
      return uri && this.builder.isProgramEntry(uri) ? uri : undefined;
    };
    commands.registerCommand({
      id: BUILD_AND_RUN, category: 'Commodore Commander',
      label: 'Build and run in emulator'
    }, {
      isVisible: arg => Boolean(entry(arg)),
      isEnabled: arg => Boolean(entry(arg)),
      execute: arg => {
        const uri = entry(arg);
        if (uri) return this.startFromAssembler(true, uri);
      }
    });
    commands.registerCommand({
      id: 'commodoreCommander.ultimate.buildAndRun', category: 'Commodore Commander',
      label: 'Build and Run on C64 Ultimate…'
    }, {
      isVisible: arg => Boolean(source(arg)),
      isEnabled: arg => Boolean(source(arg)),
      execute: arg => this.startUltimate(source(arg))
    });

    for (const [command, noDebug] of [[DebugCommands.START, false], [DebugCommands.START_NO_DEBUG, true]] as const) {
      commands.registerHandler(command.id, {
        isEnabled: (config?: unknown) => Boolean(this.hardwareOptions(config)) ||
          (!DebugSessionOptions.is(config) && Boolean(this.getAssemblerContext())),
        execute: (config?: unknown) => {
          const hardware = this.hardwareOptions(config);
          if (!hardware) return this.startFromAssembler(noDebug);
          if (!noDebug) {
            void this.messageService.warn('Use Run Without Debugging for C64 Ultimate. Select VICE for debugging.');
            return;
          }
          return this.startUltimate(undefined, hardware);
        }
      });
    }
  }

  private hardwareOptions(arg: unknown): DebugConfigurationSessionOptions | undefined {
    const options = DebugSessionOptions.is(arg) ? arg : this.debugConfigurations.current;
    return DebugSessionOptions.isConfiguration(options) && options.configuration.type === ULTIMATE_TYPE
      ? options : undefined;
  }

  private async startUltimate(source?: URI, options?: DebugConfigurationSessionOptions): Promise<void> {
    try {
      const root = options?.workspaceFolderUri ? new URI(options.workspaceFolderUri)
        : source && this.workspaceService.getWorkspaceRootUri(source);
      if (!root || root.scheme !== 'file') throw new Error('Select a local workspace program.');
      const workspaceRootUri = root.toString();
      const config = options?.configuration;
      if (config && (config.request !== 'launch' || typeof config.device !== 'string' ||
        !config.device.trim() || typeof config.program !== 'string' || !config.program.trim())) {
        throw new Error('A C64 Ultimate launch requires a device ID and a program path.');
      }
      await this.shell.saveAll();
      if (this.shell.canSaveAll()) throw new Error('Save your changes before building.');
      const program = config
        ? selectUltimateProgram((await this.buildService.getWorkspaceBuildConfiguration({ workspaceRootUri })).programs,
          uri => this.toComparableProgramPath(uri, root) === this.toComparableProgramPath(config.program, root))
        : await this.buildService.getRunProgram({ workspaceRootUri, resourceUri: source!.toString() });
      if (program.machineConfiguration && program.machineConfiguration.profile !== 'c64') {
        throw new Error('The selected program targets a different machine.');
      }
      const output = new URI(program.runProgramUri);
      if (output.scheme !== 'file' || !['.prg', '.d64'].includes(output.path.ext.toLowerCase())) {
        throw new Error('The selected program needs a local PRG or D64 output.');
      }
      const revision = async () => {
        if (!await this.fileService.exists(output)) return undefined;
        return (await this.fileService.resolve(output, { resolveMetadata: true })).etag;
      };
      await this.ultimate.runProgram(output, config?.device, () => buildFreshProgram(revision, async () => {
        if (config?.preLaunchTask !== undefined) {
          const task = await this.tasks.runWorkspaceTask(this.tasks.startUserAction(), workspaceRootUri, config.preLaunchTask);
          return !!task && await this.tasks.getExitCode(task.taskId) === 0;
        }
        const result = await this.buildService.buildAndWait({
          workspaceRootUri, profileName: program.profileName,
          programNames: ['programName' in program ? program.programName : program.name]
        });
        return result.succeeded && result.builtProgramUris.includes(program.entryUri);
      }));
    } catch (error) {
      void this.messageService.error(`C64 Ultimate: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  protected async startFromAssembler(noDebug: boolean, entry?: URI): Promise<void> {
    const context = this.getAssemblerContext(entry);
    if (!context) {
      return;
    }

    try {
      await this.shell.saveAll();
      if (this.shell.canSaveAll()) throw new Error('Save your changes before building.');
      const runProgram = await this.buildService.getRunProgram({
        workspaceRootUri: context.workspaceRootUri.toString(),
        resourceUri: context.resourceUri.toString()
      });
      // The run planner may fall back to another entry for an unowned file.
      if (entry && !new URI(runProgram.entryUri).isEqual(entry)) {
        throw new Error(`${entry.path.base} is no longer a program entry file.`);
      }
      const existing = await this.findExistingLaunchConfiguration(
        runProgram,
        context.workspaceRootUri
      );
      const configuration = existing?.configuration ??
        this.createLaunchConfiguration(runProgram, context.workspaceRootUri);
      const workspaceFolderUri = context.workspaceRootUri.toString();
      if (configuration.preLaunchTask === undefined) {
        const result = await this.buildService.buildAndWait({
          workspaceRootUri: workspaceFolderUri,
          profileName: runProgram.profileName,
          programNames: [runProgram.programName]
        });
        if (!result.succeeded || !result.builtProgramUris.includes(runProgram.entryUri)) {
          throw new Error(`Build failed for ${runProgram.programName}.`);
        }
      }
      await this.startVice(this.withNoDebug(existing ?? {
        configuration, name: configuration.name, workspaceFolderUri
      }, noDebug));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.messageService.error(`Could not start debug session: ${message}`);
    }
  }

  async startProgram(programUri: URI, noDebug: boolean): Promise<void> {
    if (programUri.scheme !== 'file') {
      throw new Error('The emulator can only launch local programs.');
    }

    const workspaceRootUri = this.workspaceService.getWorkspaceRootUri(programUri);
    const configuration = this.createDirectProgramLaunchConfiguration(
      programUri,
      noDebug
    );
    await this.startVice({
      name: configuration.name,
      configuration,
      ...(workspaceRootUri
        ? { workspaceFolderUri: workspaceRootUri.toString() }
        : {})
    });
  }

  private async startVice(options: DebugConfigurationSessionOptions): Promise<void> {
    const manager = this.debugSessionManager;
    const mode = options.configuration.viceLaunchMode ?? this.preferences.get<string>(
      COMMODORE_COMMANDER_VICE_LAUNCH_MODE_PREFERENCE, 'embedded', options.workspaceFolderUri
    );
    if (normalizeViceLaunchMode(mode) === 'external') {
      await manager.start(options);
      return;
    }
    // Theia resolves the frame port before checking for duplicate sessions.
    // Keep that single connection reserved for its owner until shutdown ends.
    if (this.launchingEmbedded) return;
    this.launchingEmbedded = true;
    try {
      const active = manager.sessions.find(session =>
        session.configuration.type === COMMODORE_VICE_DEBUG_TYPE &&
        normalizeViceLaunchMode(session.configuration.viceLaunchMode) === 'embedded'
      );
      if (active) {
        const replace = 'Stop and relaunch';
        const choice = await this.messageService.warn(
          `“${active.configuration.name}” is already running in the emulator. Stop it and start “${options.name}”?`,
          replace, 'Cancel'
        );
        if (choice !== replace) return;
        if (manager.getSession(active.id)) {
          // terminateSession starts asynchronous shutdown and returns immediately.
          await new Promise<void>((resolve, reject) => {
            const listener = manager.onDidDestroyDebugSession(session => {
              if (session.id === active.id) finish();
            });
            const timeout = setTimeout(() => finish(new Error('Timed out stopping the emulator.')), 10000);
            function finish(error?: Error): void {
              clearTimeout(timeout);
              listener.dispose();
              if (error) reject(error);
              else resolve();
            }
            manager.terminateSession(active).catch(finish);
          });
        }
      }
      await manager.start(options);
    } finally {
      this.launchingEmbedded = false;
    }
  }

  protected getAssemblerContext(resourceUri = this.editorManager.currentEditor?.editor.uri):
    | { resourceUri: URI; workspaceRootUri: URI }
    | undefined {
    if (!resourceUri || resourceUri.scheme !== 'file') {
      return undefined;
    }
    if (!isKickAssemblerFileExtension(resourceUri.path.ext)) {
      return undefined;
    }
    const workspaceRootUri = this.workspaceService.getWorkspaceRootUri(resourceUri);
    if (!workspaceRootUri) {
      return undefined;
    }
    return { resourceUri, workspaceRootUri };
  }

  protected async findExistingLaunchConfiguration(
    runProgram: KickAssemblerRunProgramSummary,
    workspaceRootUri: URI
  ): Promise<DebugConfigurationSessionOptions | undefined> {
    const expectedProgramPath = this.toComparableProgramPath(
      new URI(runProgram.runProgramUri).toString(),
      workspaceRootUri
    );
    if (!expectedProgramPath) {
      return undefined;
    }

    const options = Array.from(await this.debugConfigurations.supported);
    return options.find((candidate): candidate is DebugConfigurationSessionOptions => {
      if (!DebugSessionOptions.isConfiguration(candidate)) {
        return false;
      }
      const configuration = candidate.configuration as CommodoreViceDebugConfiguration;
      return (!candidate.workspaceFolderUri || new URI(candidate.workspaceFolderUri).isEqual(workspaceRootUri)) &&
        configuration.type === COMMODORE_VICE_DEBUG_TYPE &&
        configuration.request === 'launch' &&
        this.toComparableProgramPath(configuration.program, workspaceRootUri) ===
          expectedProgramPath;
    });
  }

  protected createLaunchConfiguration(
    runProgram: KickAssemblerRunProgramSummary,
    workspaceRootUri: URI
  ): CommodoreViceDebugConfiguration {
    const program = this.toWorkspaceLaunchPath(
      new URI(runProgram.runProgramUri),
      workspaceRootUri
    );
    return {
      type: COMMODORE_VICE_DEBUG_TYPE,
      request: 'launch',
      name: `Debug ${runProgram.programName}`,
      program,
      debugInfo: replaceExtension(program, '.dbg'),
      sourceRoot: '${workspaceFolder}',
      ...(runProgram.machineConfiguration
        ? { machine: runProgram.machineConfiguration }
        : {}),
      stopOnEntry: true
    };
  }

  protected createDirectProgramLaunchConfiguration(
    programUri: URI,
    noDebug: boolean
  ): CommodoreViceDebugConfiguration {
    const programPath = programUri.path.toString();
    const programName = programUri.path.base;
    return {
      type: COMMODORE_VICE_DEBUG_TYPE,
      request: 'launch',
      name: `${noDebug ? 'Run' : 'Debug'} ${programName}`,
      program: programPath,
      debugInfo: replaceExtension(programPath, '.dbg'),
      sourceRoot: this.workspaceService.getWorkspaceRootUri(programUri)
        ?.path.toString() ?? programUri.parent.path.toString(),
      machine: this.machineProfileSelection.getActiveMachineConfiguration(
        programUri
      ),
      stopOnEntry: !noDebug
    };
  }

  protected toWorkspaceLaunchPath(resourceUri: URI, workspaceRootUri: URI): string {
    const relativePath = workspaceRootUri.path.relative(resourceUri.path);
    if (relativePath) {
      return `\${workspaceFolder}/${relativePath.toString()}`;
    }
    return resourceUri.toString();
  }

  protected toComparableProgramPath(
    program: string | undefined,
    workspaceRootUri: URI
  ): string | undefined {
    if (!program) {
      return undefined;
    }

    const normalizedProgram = program.trim().replace(/\\/gu, '/');
    const workspaceVariableMatch = /^\$\{workspaceFolder(?::[^}]*)?\}(?:\/(.*))?$/u
      .exec(normalizedProgram);
    if (workspaceVariableMatch) {
      const relativePath = workspaceVariableMatch[1] ?? '';
      return normalizeComparablePath(
        workspaceRootUri.resolve(relativePath).path.toString()
      );
    }

    const uri = new URI(normalizedProgram);
    if (uri.scheme === 'file') {
      return normalizeComparablePath(uri.path.toString());
    }

    if (normalizedProgram.startsWith('/')) {
      return normalizeComparablePath(normalizedProgram);
    }

    return normalizeComparablePath(
      workspaceRootUri.resolve(normalizedProgram).path.toString()
    );
  }

  protected withNoDebug(
    options: DebugConfigurationSessionOptions,
    noDebug: boolean
  ): DebugConfigurationSessionOptions {
    return {
      ...options,
      configuration: {
        ...options.configuration,
        noDebug
      }
    };
  }

}

function replaceExtension(filePath: string, extension: string): string {
  const lastSlash = filePath.lastIndexOf('/');
  const lastDot = filePath.lastIndexOf('.');
  const extensionStart = lastDot > lastSlash ? lastDot : filePath.length;
  return `${filePath.slice(0, extensionStart)}${extension}`;
}

function normalizeComparablePath(filePath: string): string {
  return filePath.replace(/\/+/gu, '/').replace(/\/$/u, '');
}
