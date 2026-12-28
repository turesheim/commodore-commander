import { drawCells, type DrawingTool, type PaintMode, type ScreenBrush } from '../common/screen-drawing';
import { relativeAssetPath } from './asset-move';
import * as React from 'react';
import {
  areaBetween, colorizeArea, containsCell, dragArea, moveArea, parseSelection, pasteArea, serializeSelection, ScreenHistory,
  type CellPosition, type ScreenArea, type ScreenEditState, type ScreenSelection
} from '../common/screen-editing';

import {
  codicon, open, OpenerService,
  ReactWidget,
  Saveable,
  type SaveAsOptions
} from '@theia/core/lib/browser';
import { BinaryBuffer } from '@theia/core/lib/common/buffer';
import { Emitter } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { Message } from '@theia/core/lib/browser/widgets/widget';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MessageService } from '@theia/core/lib/common/message-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { DebugSession } from '@theia/debug/lib/browser/debug-session';
import { DebugSessionManager } from '@theia/debug/lib/browser/debug-session-manager';
import { inject, injectable } from '@theia/core/shared/inversify';

import {
  C64_COLOR_PALETTE,
  COMMODORE_CHARACTER_SET_FILE_EXTENSION,
  parseCharacterSetDocument
} from '../common/commodore-character-set-format';
import {
  COMMODORE_RAW_COLOR_FILE_EXTENSION,
  COMMODORE_RAW_SCREEN_FILE_EXTENSION,
  COMMODORE_SEQ_SCREEN_FILE_EXTENSION,
  COMMODORE_SCREEN_FILE_EXTENSION,
  applyScreenColorBytes,
  applyScreenCodeSequence,
  applySeqScreenImport,
  createDefaultScreenDocument,
  fillScreen, linkScreenCharacterSet, embedScreenCharacterSet,
  formatKickAssemblerScreen,
  getScreenCell,
  getScreenGlyphByte,
  normalizeScreenDocument,
  parseScreenDocument,
  replaceScreenCharacterSet,
  replaceScreenCharacterSetBytes,
  screenCharacterSetToBytes,
  screenToCharacterBytes,
  screenToColorBytes,
  screenToSeqBytes,
  serializeScreenDocument,
  setScreenCell,
  setScreenGlyphByte,
  setScreenHiresPixel,
  setScreenMulticolorPixel,
  transformScreenGlyph,
  type CommodoreScreenColorMode,
  type CommodoreScreenColors,
  type CommodoreScreenDocument,
  type CommodoreScreenTarget
} from '../common/commodore-screen-format';
import {
  C64_IO_BANK,
  formatAddress,
  parseOptionalAddress,
  readViceMemory,
  requireViceSession,
  resolveViceAddress,
  writeViceMemory
} from './commodore-vice-memory-transfer';
import {
  c64CharacterSetBytes,
  type MemoryCharacterSet
} from './vice-memory-widget';

export const COMMODORE_SCREEN_WIDGET_FACTORY_ID =
  'commodore-commander.screen-editor';

export interface CommodoreScreenWidgetOptions {
  readonly kind: 'navigatable';
  readonly uri: string;
}

interface ViceMemoryBank {
  readonly id: number;
  readonly name: string;
}

const drawingTools = [
  ['pencil', 'edit', 'Pencil', 'Drag to paint a continuous stroke'],
  ['text', 'text-size', 'Text', 'Click to place the cursor and type screen characters'],
  ['eraser', 'eraser', 'Eraser', 'Drag to erase characters, keeping cell colors'],
  ['line', 'dash', 'Line', 'Drag between two endpoints'],
  ['outline', 'chrome-maximize', 'Rectangle', 'Drag to outline a rectangle'],
  ['rectangle', 'primitive-square', 'Filled rectangle', 'Drag to fill a rectangle'],
  ['fill', 'paintcan', 'Flood fill', 'Fill connected matching cells'],
  ['replace', 'replace-all', 'Replace', 'Replace matching cells across the screen']
] as const;

type ScreenColorRole = keyof CommodoreScreenColors;
type ColorSelectorId = ScreenColorRole | 'paint';
type ScreenViceTransferScope =
  | 'screenAndColor'
  | 'screen'
  | 'color'
  | 'characterSet'
  | 'colors'
  | 'all';

const GLOBAL_COLOR_CHOICES: readonly {
  readonly role: ScreenColorRole;
  readonly label: string;
  readonly detail?: string;
}[] = [
  { role: 'border', label: 'border', detail: '$D020' },
  { role: 'background', label: 'backgr.', detail: '$D021' },
  { role: 'multicolor1', label: 'multi 1', detail: '$D022' },
  { role: 'multicolor2', label: 'multi 2', detail: '$D023' }
];

@injectable()
export class CommodoreScreenWidget extends ReactWidget {
  @inject(FileService)
  protected readonly fileService!: FileService;

  @inject(FileDialogService)
  protected readonly fileDialogService!: FileDialogService;

  @inject(MessageService)
  protected readonly messageService!: MessageService;

  @inject(WorkspaceService)
  protected readonly workspaceService!: WorkspaceService;

  @inject(DebugSessionManager)
  protected readonly debugSessionManager!: DebugSessionManager;

  protected readonly dirtyChangedEmitter = new Emitter<void>();
  protected readonly contentChangedEmitter = new Emitter<void>();
  @inject(OpenerService) protected readonly opener!: OpenerService;
  private fontWatch?: { dispose(): void };
  private fontError = '';
  private fontGeneration = 0;
  protected resourceUri: URI | undefined;
  protected document = createDefaultScreenDocument();
  private readonly history = new ScreenHistory();
  private selection?: ScreenSelection;
  private selecting = false;
  private tool: DrawingTool | 'text' = 'pencil';
  private paintMode: PaintMode = 'both';
  private zoom = 2;
  private grid = false;
  private inspectorTab: 'Characters' | 'Colors' | 'Glyph' | 'VICE' = 'Characters';
  protected selectedCharacter = 32;
  protected selectedColor = this.document.colors.foreground;
  protected glyphPaintValue = 1;
  protected cursorColumn = 0;
  protected cursorRow = 0;
  protected openColorSelector: ColorSelectorId | undefined;
  protected screenAddressInput = '$0400';
  protected colorAddressInput = '$D800';
  protected characterDataAddressInput = '$2000';
  protected memoryTransferScope: ScreenViceTransferScope = 'screenAndColor';
  protected viceStatus = 'Emulator memory actions use the active stopped debug session.';
  protected dirty = false;
  protected loaded = false;

  readonly saveable: Saveable;

  constructor() {
    super();
    const widget = this;
    this.saveable = {
      autosaveable: false,
      get dirty() {
        return widget.dirty;
      },
      onDirtyChanged: this.dirtyChangedEmitter.event,
      onContentChanged: this.contentChangedEmitter.event,
      createSnapshot: () => ({ value: JSON.stringify(this.document) }),
      applySnapshot: (snapshot: Saveable.Snapshot) => {
        const value = Saveable.Snapshot.read(snapshot);
        if (value) this.markChanged(JSON.parse(value));
      },
      save: () => this.save(),
      saveAs: (options: SaveAsOptions) => this.saveAs(options),
      filters: () => ({
        'Commodore Commander Screen': [
          COMMODORE_SCREEN_FILE_EXTENSION.slice(1)
        ]
      })
    };
  }

  async initialize(resourceUri: URI): Promise<void> {
    this.resourceUri = resourceUri;
    this.id = `${COMMODORE_SCREEN_WIDGET_FACTORY_ID}:${resourceUri.toString()}`;
    this.title.label = resourceUri.path.base;
    this.title.caption = resourceUri.toString();
    this.title.iconClass = codicon('layout');
    this.title.closable = true;
    this.addClass('cc-screen-editor');
    // Chromium may target the document body when a canvas has focus.
    const owner = this.node.ownerDocument;
    for (const type of ['copy', 'paste'] as const) {
      owner.addEventListener(type, this.handleClipboard, true);
      this.toDispose.push({ dispose: () => owner.removeEventListener(type, this.handleClipboard, true) });
    }
    this.toDispose.push(this.fileService.onDidFilesChange(event => {
      const uri = this.fontUri();
      if (uri && event.contains(uri)) void this.refreshFont();
    }));
    await this.load();
  }

  getResourceUri(): URI | undefined {
    return this.resourceUri;
  }

  createMoveToUri(resourceUri: URI): URI | undefined {
    return resourceUri;
  }

  override dispose(): void {
    this.fontGeneration++;
    this.fontWatch?.dispose();
    this.dirtyChangedEmitter.dispose();
    this.contentChangedEmitter.dispose();
    super.dispose();
  }

  protected override onActivateRequest(msg: Message): void {
    super.onActivateRequest(msg);
    this.node.focus();
  }

  protected async load(): Promise<void> {
    if (!this.resourceUri) {
      return;
    }

    try {
      if (await this.fileService.exists(this.resourceUri)) {
        const content = await this.fileService.read(this.resourceUri, {
          acceptTextOnly: true
        });
        this.document = this.withFilenameDerivedName(
          parseScreenDocument(content.value)
        );
      } else {
        this.document = this.withFilenameDerivedName(
          createDefaultScreenDocument(this.resourceUri.path.name)
        );
        await this.writeDocument(this.resourceUri);
      }
      this.selectedColor = this.document.colors.foreground;
      this.glyphPaintValue = this.document.colorMode === 'multicolor' ? 3 : 1;
      this.syncTargetInputsFromDocument();
      this.watchFont();
      await this.refreshFont();
      this.history.reset(this.document);
      this.loaded = true;
      this.setDirty(false);
      this.update();
    } catch (error) {
      this.messageService.error(
        `Could not open screen: ${toErrorMessage(error)}`
      );
    }
  }

  async save(): Promise<void> {
    if (!this.resourceUri) {
      return;
    }

    const written = this.document;
    await this.writeDocument(this.resourceUri);
    this.history.markSaved(written);
    this.setDirty(this.history.dirty);
    this.messageService.info(`Saved ${this.resourceUri.path.base}.`);
  }

  async saveAs(options: SaveAsOptions): Promise<void> {
    const parent = this.resourceUri?.parent;
    if (parent) {
      const rewrite = (path: string) => relativeAssetPath(options.target.parent, parent.resolve(path).normalizePath());
      this.history.rewriteFonts(rewrite);
      const source = this.document.characterSet.source;
      if (source) this.document.characterSet.source = rewrite(source);
    }
    this.resourceUri = options.target;
    this.watchFont();
    this.title.label = options.target.path.base;
    this.title.caption = options.target.toString();
    await this.save();
  }

  protected async writeDocument(uri: URI): Promise<void> {
    this.document = this.withFilenameDerivedName(this.document, uri);
    await this.fileService.write(uri, serializeScreenDocument(this.document));
  }

  private editState(): ScreenEditState {
    return { document: this.document, column: this.cursorColumn, row: this.cursorRow, selection: this.selection };
  }

  restoreEdit(direction: 'undo' | 'redo'): void {
    const state = this.history.restore(this.editState(), direction);
    if (!state) return;
    this.selecting = !!state.selection;
    this.cursorColumn = state.column;
    this.cursorRow = state.row;
    this.selection = state.selection;
    this.openColorSelector = undefined;
    this.syncTargetInputs(state.document.target);
    if (this.document.colorMode !== state.document.colorMode) {
      this.glyphPaintValue = state.document.colorMode === 'multicolor' ? 3 : 1;
    }
    this.applyDocument(state.document);
  }

  protected markChanged(document: CommodoreScreenDocument, selection?: ScreenSelection): void {
    const next = normalizeScreenDocument(document);
    const changed = this.history.record(this.editState(), next);
    this.selection = selection;
    this.selecting = !!selection;
    if (selection) {
      this.cursorColumn = selection.column;
      this.cursorRow = selection.row;
    }
    if (changed) this.applyDocument(next);
    else this.update();
  }

  private applyDocument(document: CommodoreScreenDocument): void {
    const previousSource = this.document.characterSet.source;
    this.document = this.withFilenameDerivedName(document);
    if (previousSource !== this.document.characterSet.source) {
      this.watchFont();
      void this.refreshFont();
    }
    this.cursorColumn = Math.min(this.cursorColumn, this.document.geometry.columns - 1);
    this.cursorRow = Math.min(this.cursorRow, this.document.geometry.rows - 1);
    this.setDirty(this.history.dirty);
    this.contentChangedEmitter.fire();
    this.update();
  }

  private selectArea(area?: ScreenArea): void {
    this.selection = area;
    this.selecting = !!area;
    if (area) {
      this.cursorColumn = area.column;
      this.cursorRow = area.row;
    }
    this.update();
  }

  private moveSelection(target: ScreenArea): void {
    if (!this.selection) return;
    const edit = moveArea(this.document, this.selection, target);
    this.markChanged(edit.document, edit.selection);
  }

  private readonly handleClipboard = (event: ClipboardEvent): void => {
    const owner = this.node.ownerDocument;
    const target = event.target === owner.body ? owner.activeElement : event.target;
    if (!this.loaded || !event.clipboardData || event.defaultPrevented ||
        !(target instanceof HTMLElement) || !this.node.contains(target) ||
        target.isContentEditable || target.closest('input, textarea, select')) return;
    if (event.type === 'copy') {
      if (!this.selection || owner.getSelection()?.isCollapsed === false) return;
      event.clipboardData.setData('text/plain', serializeSelection(this.document, this.selection));
    } else {
      const block = parseSelection(event.clipboardData.getData('text/plain'));
      if (!block) return;
      const edit = pasteArea(this.document, block, { column: this.cursorColumn, row: this.cursorRow });
      if (edit) this.markChanged(edit.document, edit.selection);
      else this.messageService.warn('The copied area is larger than this screen.');
    }
    event.preventDefault();
    event.stopPropagation();
  };

  protected withFilenameDerivedName(
    document: CommodoreScreenDocument,
    uri = this.resourceUri
  ): CommodoreScreenDocument {
    const name = uri?.path.name;
    if (!name || document.metadata.name === name) {
      return document;
    }
    return {
      ...document,
      metadata: {
        ...document.metadata,
        name
      }
    };
  }

  protected setDirty(dirty: boolean): void {
    if (this.dirty === dirty) {
      return;
    }
    this.dirty = dirty;
    this.dirtyChangedEmitter.fire();
  }

  protected syncTargetInputsFromDocument(): void {
    this.syncTargetInputs(this.document.target);
  }

  protected syncTargetInputs(target: CommodoreScreenTarget): void {
    this.screenAddressInput = formatAddress(target.screenAddress);
    this.colorAddressInput = formatAddress(target.colorAddress);
    this.characterDataAddressInput = formatAddress(target.characterDataAddress);
  }

  protected setTargetInput(
    field: keyof CommodoreScreenTarget,
    value: string
  ): void {
    if (field === 'screenAddress') {
      this.screenAddressInput = value;
    } else if (field === 'colorAddress') {
      this.colorAddressInput = value;
    } else {
      this.characterDataAddressInput = value;
    }
    this.update();
  }

  protected setTargetValue(
    field: keyof CommodoreScreenTarget,
    value: number
  ): void {
    const target = {
      ...this.document.target,
      [field]: value & 0xffff
    };
    this.syncTargetInputs(target);
    this.markChanged({
      ...this.document,
      target
    });
  }

  protected async readViceMemory(): Promise<void> {
    const session = requireViceSession(this.debugSessionManager, false);
    const scope = this.memoryTransferScope;
    if (this.fontUri() && (scope === 'characterSet' || scope === 'all')) {
      throw new Error('Embed the linked character set before reading glyphs from VICE.');
    }
    const target = await this.resolveTargetAddresses(session, scope);
    let next: CommodoreScreenDocument = {
      ...this.document,
      target
    };
    const messages: string[] = [];

    if (scope === 'screenAndColor' || scope === 'screen' || scope === 'all') {
      const bytes = await readViceMemory(
        session,
        target.screenAddress,
        this.document.cells.length,
        { sideEffects: false }
      );
      next = applyScreenCodeSequence(next, bytes);
      messages.push(`${bytes.length} screen byte(s)`);
    }

    if (scope === 'screenAndColor' || scope === 'color' || scope === 'all') {
      const bytes = await readViceMemory(
        session,
        target.colorAddress,
        this.document.cells.length,
        { sideEffects: false, bankId: C64_IO_BANK }
      );
      next = applyScreenColorBytes(next, bytes);
      messages.push(`${bytes.length} color byte(s)`);
    }

    if (scope === 'characterSet' || scope === 'all') {
      const bytes = await readScreenCharacterSetMemory(
        session,
        target.characterDataAddress,
        CHARACTER_SET_BYTE_COUNT
      );
      next = replaceScreenCharacterSetBytes(next, bytes);
      messages.push(
        `${bytes.length} ${characterSetMemorySource(target.characterDataAddress)} byte(s)`
      );
    }

    if (scope === 'colors' || scope === 'all') {
      const bytes = await readViceMemory(
        session,
        VIC_COLOR_REGISTER_ADDRESS,
        VIC_COLOR_REGISTER_COUNT,
        { sideEffects: false, bankId: C64_IO_BANK }
      );
      next = applyVicColorBytes(next, bytes);
      messages.push('VIC color registers');
    }

    this.syncTargetInputs(target);
    this.viceStatus = `Read ${messages.join(', ')} from VICE.`;
    this.markChanged(next);
  }

  protected async writeViceMemory(): Promise<void> {
    if (this.fontError && ['characterSet', 'all'].includes(this.memoryTransferScope)) {
      throw new Error(this.fontError);
    }
    const session = requireViceSession(this.debugSessionManager, true);
    const scope = this.memoryTransferScope;
    const target = await this.resolveTargetAddresses(session, scope);
    const messages: string[] = [];

    if (scope === 'screenAndColor' || scope === 'screen' || scope === 'all') {
      const bytes = screenToCharacterBytes(this.document);
      await writeViceMemory(
        session,
        target.screenAddress,
        bytes,
        { sideEffects: false }
      );
      messages.push(`${bytes.length} screen byte(s)`);
    }

    if (scope === 'screenAndColor' || scope === 'color' || scope === 'all') {
      const bytes = screenToColorBytes(this.document);
      await writeViceMemory(
        session,
        target.colorAddress,
        bytes,
        { sideEffects: false, bankId: C64_IO_BANK }
      );
      messages.push(`${bytes.length} color byte(s)`);
    }

    if (scope === 'characterSet' || scope === 'all') {
      const bytes = screenCharacterSetToBytes(this.document);
      await writeViceMemory(
        session,
        target.characterDataAddress,
        bytes,
        { sideEffects: false }
      );
      messages.push(`${bytes.length} character byte(s)`);
    }

    if (scope === 'colors' || scope === 'all') {
      await writeViceMemory(
        session,
        VIC_COLOR_REGISTER_ADDRESS,
        this.vicColorBytes(),
        { sideEffects: true, bankId: C64_IO_BANK }
      );
      messages.push('VIC color registers');
    }

    this.viceStatus = `Wrote ${messages.join(', ')} to VICE.`;
    this.storeResolvedTarget(target);
  }

  protected async resolveTargetAddresses(
    session: DebugSession,
    scope: ScreenViceTransferScope
  ): Promise<CommodoreScreenTarget> {
    return {
      screenAddress: scope === 'screenAndColor' || scope === 'screen' || scope === 'all'
        ? await resolveViceAddress(session, this.screenAddressInput)
        : this.document.target.screenAddress,
      colorAddress: scope === 'screenAndColor' || scope === 'color' || scope === 'all'
        ? await resolveViceAddress(session, this.colorAddressInput)
        : this.document.target.colorAddress,
      characterDataAddress: scope === 'characterSet' || scope === 'all'
        ? await resolveViceAddress(session, this.characterDataAddressInput)
        : this.document.target.characterDataAddress
    };
  }

  protected storeResolvedTarget(target: CommodoreScreenTarget): void {
    this.syncTargetInputs(target);
    if (sameScreenTarget(target, this.document.target)) {
      this.update();
      return;
    }
    this.markChanged({
      ...this.document,
      target
    });
  }

  protected vicColorBytes(): Uint8Array {
    return Uint8Array.of(
      this.document.colors.border & 0x0f,
      this.document.colors.background & 0x0f,
      this.document.colors.multicolor1 & 0x0f,
      this.document.colors.multicolor2 & 0x0f
    );
  }

  protected runViceAction(action: () => Promise<void>): void {
    void action().catch((error) => {
      this.viceStatus = error instanceof Error ? error.message : String(error);
      this.update();
    });
  }

  async updateFontReference(rewrite: (path: string) => string | undefined): Promise<void> {
    this.history.rewriteFonts(rewrite);
    const source = this.document.characterSet.source;
    const next = source && rewrite(source);
    if (!next || next === source) return;
    // Keep unsaved screen edits and the existing dirty state.
    this.document.characterSet.source = next;
    this.watchFont();
    await this.refreshFont();
  }

  private fontUri(): URI | undefined {
    const source = this.document.characterSet.source;
    return source ? this.resourceUri?.parent.resolve(source).normalizePath() : undefined;
  }

  private watchFont(): void {
    this.fontGeneration++;
    this.fontError = '';
    this.fontWatch?.dispose();
    const uri = this.fontUri();
    this.fontWatch = uri ? this.fileService.watch(uri.parent, { recursive: false, excludes: [] }) : undefined;
  }

  private async refreshFont(): Promise<void> {
    const uri = this.fontUri();
    if (!uri) return;
    const generation = ++this.fontGeneration;
    try {
      const content = await this.fileService.read(uri, { acceptTextOnly: true });
      if (generation !== this.fontGeneration) return;
      this.document = linkScreenCharacterSet(this.document, this.document.characterSet.source!,
        parseCharacterSetDocument(content.value));
      this.fontError = '';
    } catch (error) {
      if (generation !== this.fontGeneration) return;
      this.fontError = 'Cannot refresh linked font. Preview may be outdated. ' + toErrorMessage(error);
    }
    this.update();
  }

  protected async importCharacterSet(link = false): Promise<void> {
    const root = this.resourceUri
      ? await this.fileService.resolve(this.resourceUri.parent)
      : (await this.workspaceService.roots)[0];
    const source = await this.fileDialogService.showOpenDialog(
      {
        title: link ? 'Link Character Set' : 'Use Character Set',
        openLabel: link ? 'Link' : 'Use',
        canSelectFiles: true,
        canSelectFolders: false,
        filters: {
          'Commodore Commander Character Set': [
            COMMODORE_CHARACTER_SET_FILE_EXTENSION.slice(1)
          ]
        }
      },
      root
    );
    if (!source) {
      return;
    }

    const content = await this.fileService.read(source, {
      acceptTextOnly: true
    });
    const characterSet = parseCharacterSetDocument(content.value);
    if (link && this.resourceUri) {
      this.markChanged(linkScreenCharacterSet(this.document, relativeAssetPath(this.resourceUri.parent, source), characterSet));
      return;
    }
    this.selectedColor = characterSet.colors.foreground;
    this.glyphPaintValue = characterSet.colorMode === 'multicolor' ? 3 : 1;
    this.markChanged(replaceScreenCharacterSet(this.document, characterSet));
    this.messageService.info(`Using ${source.path.base}.`);
  }

  protected async importSeq(): Promise<void> {
    const root = this.resourceUri
      ? await this.fileService.resolve(this.resourceUri.parent)
      : (await this.workspaceService.roots)[0];
    const source = await this.fileDialogService.showOpenDialog(
      {
        title: 'Import PETSCII SEQ',
        openLabel: 'Import',
        canSelectFiles: true,
        canSelectFolders: false,
        filters: {
          'PETSCII SEQ Files': [
            COMMODORE_SEQ_SCREEN_FILE_EXTENSION.slice(1)
          ]
        }
      },
      root
    );
    if (!source) {
      return;
    }

    const content = await this.fileService.readFile(source);
    const bytes = content.value.buffer;
    const imported = applySeqScreenImport(this.document, bytes);
    this.markChanged(imported.document);
    this.messageService.info(
      `Imported ${imported.importedCharacters} PETSCII character(s) from ${source.path.base}.`
    );
  }

  protected async exportScreenBytes(): Promise<void> {
    const target = await this.pickExportTarget(
      'Export Screen Codes',
      COMMODORE_RAW_SCREEN_FILE_EXTENSION
    );
    if (!target) {
      return;
    }

    await this.fileService.writeFile(
      target,
      BinaryBuffer.wrap(screenToCharacterBytes(this.document))
    );
    this.messageService.info(`Exported ${target.path.base}.`);
  }

  protected async exportSeq(): Promise<void> {
    const target = await this.pickExportTarget(
      'Export PETSCII SEQ',
      COMMODORE_SEQ_SCREEN_FILE_EXTENSION
    );
    if (!target) {
      return;
    }

    await this.fileService.writeFile(
      target,
      BinaryBuffer.wrap(screenToSeqBytes(this.document))
    );
    this.messageService.info(`Exported ${target.path.base}.`);
  }

  protected async exportColorBytes(): Promise<void> {
    const target = await this.pickExportTarget(
      'Export Color RAM',
      COMMODORE_RAW_COLOR_FILE_EXTENSION
    );
    if (!target) {
      return;
    }

    await this.fileService.writeFile(
      target,
      BinaryBuffer.wrap(screenToColorBytes(this.document))
    );
    this.messageService.info(`Exported ${target.path.base}.`);
  }

  protected async exportAssembler(): Promise<void> {
    const target = await this.pickExportTarget(
      'Export KickAssembler Screen',
      '.asm'
    );
    if (!target) {
      return;
    }

    await this.fileService.write(
      target,
      formatKickAssemblerScreen(
        this.withFilenameDerivedName(this.document),
        this.resourceUri?.path.name || 'Screen'
      )
    );
    this.messageService.info(`Exported ${target.path.base}.`);
  }

  protected async pickExportTarget(
    title: string,
    extension: string
  ): Promise<URI | undefined> {
    const root = this.resourceUri
      ? await this.fileService.resolve(this.resourceUri.parent)
      : (await this.workspaceService.roots)[0];
    const baseName = this.resourceUri?.path.name || 'screen';
    return this.fileDialogService.showSaveDialog(
      {
        title,
        saveLabel: 'Export',
        inputValue: `${baseName}${extension}`,
        filters: {
          [extension.toUpperCase().replace('.', '')]: [extension.slice(1)]
        }
      },
      root
    );
  }

  protected selectCharacter(character: number): void {
    this.selectedCharacter = character & 0xff;
    this.openColorSelector = undefined;
    this.update();
  }

  protected setColorMode(colorMode: CommodoreScreenColorMode): void {
    this.openColorSelector = undefined;
    this.glyphPaintValue = colorMode === 'multicolor' ? 3 : 1;
    this.markChanged({
      ...this.document,
      colorMode
    });
  }

  protected setGlyphPaintValue(value: number): void {
    this.glyphPaintValue = value & 0x03;
    this.openColorSelector = undefined;
    this.update();
  }

  protected setGlobalColor(role: ScreenColorRole, index: number): void {
    this.openColorSelector = undefined;
    this.markChanged({
      ...this.document,
      colors: {
        ...this.document.colors,
        [role]: index
      }
    });
  }

  protected setSelectedColor(index: number): void {
    this.selectedColor = index & 0x0f;
    this.openColorSelector = undefined;
    this.update();
  }

  protected toggleColorSelector(selector: ColorSelectorId): void {
    this.openColorSelector = this.openColorSelector === selector
      ? undefined
      : selector;
    this.update();
  }

  protected closeColorSelector(): void {
    if (!this.openColorSelector) {
      return;
    }
    this.openColorSelector = undefined;
    this.update();
  }

  protected paintCell(column: number, row: number): void {
    this.cursorColumn = column;
    this.cursorRow = row;
    this.markChanged(
      setScreenCell(this.withSelectedColor(this.document), column, row, {
        character: this.selectedCharacter,
        color: this.selectedColor
      })
    );
  }

  protected pickCell(column: number, row: number): void {
    const cell = getScreenCell(this.document, column, row);
    if (!cell) {
      return;
    }
    this.cursorColumn = column;
    this.cursorRow = row;
    this.selectedCharacter = cell.character;
    this.selectedColor = cell.color;
    this.openColorSelector = undefined;
    this.update();
  }

  protected clearCell(column = this.cursorColumn, row = this.cursorRow): void {
    this.cursorColumn = column;
    this.cursorRow = row;
    this.markChanged(
      setScreenCell(this.withSelectedColor(this.document), column, row, {
        character: 32,
        color: this.selectedColor
      })
    );
  }

  protected typeCharacter(character: number): void {
    this.selectedCharacter = character & 0xff;
    this.paintCell(this.cursorColumn, this.cursorRow);
    this.moveCursor(1, 0, true);
  }

  protected moveCursor(
    deltaColumn: number,
    deltaRow: number,
    wrap = false
  ): void {
    const { columns, rows } = this.document.geometry;
    let column = this.cursorColumn + deltaColumn;
    let row = this.cursorRow + deltaRow;
    if (wrap) {
      while (column >= columns) {
        column -= columns;
        row += 1;
      }
      while (column < 0) {
        column += columns;
        row -= 1;
      }
    }
    this.cursorColumn = Math.max(0, Math.min(columns - 1, column));
    this.cursorRow = Math.max(0, Math.min(rows - 1, row));
    this.update();
  }

  protected fillWithSelection(): void {
    this.markChanged(
      fillScreen(this.withSelectedColor(this.document), {
        character: this.selectedCharacter,
        color: this.selectedColor
      })
    );
  }

  protected clearScreen(): void {
    this.markChanged(
      fillScreen(this.withSelectedColor(this.document), {
        character: 32,
        color: this.selectedColor
      })
    );
  }

  protected paintHiresGlyphPixel(x: number, y: number): void {
    this.markChanged(
      setScreenHiresPixel(
        this.document,
        this.selectedCharacter,
        x,
        y,
        this.glyphPaintValue !== 0
      )
    );
  }

  protected paintMulticolorGlyphPixel(x: number, y: number): void {
    this.markChanged(
      setScreenMulticolorPixel(
        this.document,
        this.selectedCharacter,
        x,
        y,
        this.glyphPaintValue
      )
    );
  }

  protected clearSelectedGlyph(): void {
    let next = this.document;
    for (let row = 0; row < 8; row += 1) {
      next = setScreenGlyphByte(next, this.selectedCharacter, row, 0);
    }
    this.markChanged(next);
  }

  protected invertSelectedGlyph(): void {
    this.markChanged(
      transformScreenGlyph(
        this.document,
        this.selectedCharacter,
        (bytes) => bytes.map((byte) => byte ^ 0xff)
      )
    );
  }

  protected flipSelectedGlyphHorizontally(): void {
    this.markChanged(
      transformScreenGlyph(
        this.document,
        this.selectedCharacter,
        (bytes) => bytes.map((byte) =>
          this.document.colorMode === 'multicolor'
            ? reverseMulticolorPairs(byte)
            : reverseBits(byte)
        )
      )
    );
  }

  protected flipSelectedGlyphVertically(): void {
    this.markChanged(
      transformScreenGlyph(
        this.document,
        this.selectedCharacter,
        (bytes) => [...bytes].reverse()
      )
    );
  }

  protected shiftSelectedGlyph(dx: number, dy: number): void {
    const rows = Array.from({ length: 8 }, (_, row) =>
      getScreenGlyphByte(this.document, this.selectedCharacter, row)
    );
    const bitShift = Math.abs(dx) * (
      this.document.colorMode === 'multicolor' ? 2 : 1
    );
    const shifted = rows.map((_row, y) => {
      const sourceY = y - dy;
      if (sourceY < 0 || sourceY >= 8) {
        return 0;
      }
      if (dx === 0) {
        return rows[sourceY];
      }
      return dx < 0
        ? (rows[sourceY] << bitShift) & 0xff
        : rows[sourceY] >> bitShift;
    });
    this.markChanged(
      transformScreenGlyph(this.document, this.selectedCharacter, () => shifted)
    );
  }

  protected withSelectedColor(
    document: CommodoreScreenDocument
  ): CommodoreScreenDocument {
    return {
      ...document,
      colors: {
        ...document.colors,
        foreground: this.selectedColor
      }
    };
  }

  protected render(): React.ReactNode {
    if (!this.loaded) {
      return (
        <div style={rootStyle}>
          <div style={loadingStyle}>Loading screen...</div>
        </div>
      );
    }

    return (
      <div style={rootStyle}>
        {this.renderToolbar()}
        <div style={bodyStyle}>
          <section style={screenSectionStyle}>
            {this.renderScreenPanel()}
          </section>
          <section style={toolsSectionStyle}>
            {this.renderBrushPanel()}
            <div style={toolRowStyle} role="group" aria-label="Screen inspector">
              {(['Characters', 'Colors', 'Glyph', 'VICE'] as const).map(tab => (
                <button key={tab} style={toolStyle(this.inspectorTab === tab)}
                  aria-pressed={this.inspectorTab === tab}
                  onClick={() => { this.inspectorTab = tab; this.openColorSelector = undefined; this.update(); }}>
                  {tab}
                </button>
              ))}
            </div>
            <div key={this.inspectorTab} style={{ overflow: 'auto', display: 'grid', gap: 10, alignContent: 'start' }}>
              {this.inspectorTab === 'Characters' && this.renderCharacterTable()}
              {this.inspectorTab === 'Colors' && this.renderInspector()}
              {this.inspectorTab === 'Glyph' && this.renderBitmapEditor()}
              {this.inspectorTab === 'VICE' && <>{this.renderTargetPanel()}{this.renderVicePanel()}</>}
            </div>
          </section>
        </div>
      </div>
    );
  }

  protected renderToolbar(): React.ReactNode {
    return (
      <div style={toolbarStyle}>
        <button
          style={commandButtonStyle}
          title='Save the current screen file'
          onClick={() => void this.save()}
        >
          <span className={codicon('save')} /> Save
        </button>
        <button
          style={commandButtonStyle}
          title='Replace the embedded character set with a .charset file'
          onClick={() => void this.importCharacterSet()}
        >
          <span className={codicon('symbol-color')} /> Use .charset
        </button>
        <button
          style={commandButtonStyle}
          title='Use a shared .charset file and follow saved changes'
          onClick={() => void this.importCharacterSet(true).catch(error => this.messageService.error(toErrorMessage(error)))}
        >
          <span className={codicon('link')} /> Link .charset
        </button>
        <button
          style={commandButtonStyle}
          title='Import a PETSCII control stream from a .seq file'
          onClick={() => void this.importSeq()}
        >
          <span className={codicon('folder-opened')} /> Import .SEQ
        </button>
        <button
          style={commandButtonStyle}
          title='Export screen-code bytes as a .scr file'
          onClick={() => void this.exportScreenBytes()}
        >
          <span className={codicon('file-binary')} /> .SCR
        </button>
        <button
          style={commandButtonStyle}
          title='Export a PETSCII control stream as a .seq file'
          onClick={() => void this.exportSeq()}
        >
          <span className={codicon('file-binary')} /> .SEQ
        </button>
        <button
          style={commandButtonStyle}
          title='Export color RAM bytes as a .col file'
          onClick={() => void this.exportColorBytes()}
        >
          <span className={codicon('symbol-color')} /> .COL
        </button>
        <button
          style={commandButtonStyle}
          title='Export screen data as KickAssembler source'
          onClick={() => void this.exportAssembler()}
        >
          <span className={codicon('file-code')} /> ASM
        </button>
        <label style={fieldLabelStyle}>
          Mode
          <select
            value={this.document.colorMode}
            onChange={(event) =>
              this.setColorMode(event.currentTarget.value as CommodoreScreenColorMode)
            }
            style={selectStyle}
          >
            <option value='hires'>Single color</option>
            <option value='multicolor'>Multi-color</option>
          </select>
        </label>
      </div>
    );
  }

  private get brush(): ScreenBrush | undefined {
    if (this.tool === 'text') return undefined;
    return { tool: this.tool, mode: this.paintMode, character: this.selectedCharacter, color: this.selectedColor };
  }

  private commitDrawing(document: CommodoreScreenDocument, cell: CellPosition): void {
    this.cursorColumn = cell.column;
    this.cursorRow = cell.row;
    this.markChanged(this.tool === 'eraser' || this.paintMode === 'character' || document === this.document
      ? document : this.withSelectedColor(document));
  }

  private renderBrushPanel(): React.ReactNode {
    return (
      <div style={{ display: 'grid', gap: 8 }}>
        <div style={{ ...toolRowStyle, alignItems: 'center' }}>
          {this.renderGlyphPreview(this.selectedCharacter, 3, this.selectedColor)}
          <strong>${hexByte(this.selectedCharacter)}</strong>
          <span style={smallDetailStyle}>{this.selectedCharacter}</span>
          <span style={smallDetailStyle}>Right-click to sample</span>
          <span style={{ marginLeft: 'auto' }}>{C64_COLOR_PALETTE[this.selectedColor].name}</span>
          {this.renderPaintColorButton()}
        </div>
        <div role="group" aria-label="C64 paint colors"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(16, 1fr)', gap: 2, padding: 2 }}>
          {C64_COLOR_PALETTE.map(color => (
            <button key={color.index} title={color.index + ' ' + color.name}
              aria-label={'Paint ' + color.name} aria-pressed={this.selectedColor === color.index}
              onClick={() => this.setSelectedColor(color.index)}
              style={{
                background: color.hex, border: '1px solid var(--theia-editorGroup-border)', height: 24, padding: 0,
                color: color.text, fontSize: 11, cursor: 'pointer',
                boxShadow: this.selectedColor === color.index ? glyphSelectedShadow : undefined
              }}>
              {this.selectedColor === color.index ? '✓' : color.index.toString(16).toUpperCase()}
            </button>
          ))}
        </div>
      </div>
    );
  }

  protected renderScreenPanel(): React.ReactNode {
    const tool = drawingTools.find(([id]) => id === this.tool)!;
    return (
      <div style={screenPanelStyle}>
        <div style={screenStatusStyle}>
          <span>{this.document.geometry.columns} × {this.document.geometry.rows}</span>
          <span>row {this.cursorRow + 1}, col {this.cursorColumn + 1}</span>
          <span>{this.selecting ? 'Select area' : tool[2]}</span>
          {!this.selecting && <span>{tool[3]}</span>}
          {this.selection && <span>
            {this.selection.width} × {this.selection.height} · {this.selection.underlay
              ? 'Drag to position copy' : 'Drag to move or copy and paste to duplicate'}
          </span>}
        </div>
        <div style={{ ...toolRowStyle, alignItems: 'center' }}>
          <button style={iconButtonStyle} title='Undo' aria-label='Undo'
            disabled={!this.history.canUndo} onClick={() => this.restoreEdit('undo')}>
            <span className={codicon('reply')} />
          </button>
          <button style={iconButtonStyle} title='Redo' aria-label='Redo'
            disabled={!this.history.canRedo} onClick={() => this.restoreEdit('redo')}>
            <span className={codicon('redo')} />
          </button>
          <div role="group" aria-label="Drawing tools" style={{ display: 'flex', gap: 2 }}>
            {drawingTools.map(([id, icon, label, hint]) => {
              const active = !this.selecting && this.tool === id;
              return (
                <button key={id} aria-label={label} title={label + ' — ' + hint} aria-pressed={active}
                  style={toolStyle(active, true)} onClick={() => { this.tool = id; this.selectArea(); }}>
                  <span className={codicon(icon)} style={id === 'line' ? { transform: 'rotate(-45deg)' } : undefined} />
                </button>
              );
            })}
          </div>
          <select aria-label="Paint mode" title="What to match and paint" style={selectStyle}
            disabled={this.selecting || this.tool === 'eraser' || this.tool === 'text'}
            value={this.paintMode}
            onChange={event => { this.paintMode = event.currentTarget.value as PaintMode; this.update(); }}>
            <option value="both">Char + color</option>
            <option value="character">Char only</option>
            <option value="color">Color only</option>
          </select>
          <button style={toolStyle(this.selecting)} aria-pressed={this.selecting}
            title='Select a rectangle or Shift-drag on the screen. Press Escape to return to painting.'
            onClick={() => {
              if (this.selecting) this.selectArea();
              else { this.selecting = true; this.update(); }
            }}>
            <span className={codicon('selection')} /> {this.selecting ? 'End selection' : 'Select area'}
          </button>
          {this.selecting && <button style={commandButtonStyle} disabled={!this.selection}
            title='Apply the current character color to the selection'
            onClick={() => {
              if (this.selection) this.markChanged(colorizeArea(this.document, this.selection, this.selectedColor), this.selection);
            }}>
            <span style={{ background: paletteColor(this.selectedColor), width: 12, height: 12 }} /> Colorize
          </button>}
          <button style={toolStyle(this.grid, true)} title="Toggle cell grid" aria-label="Cell grid"
            aria-pressed={this.grid} onClick={() => { this.grid = !this.grid; this.update(); }}>
            <span className={codicon('table')} />
          </button>
          <select aria-label="Zoom" title="Canvas zoom" value={this.zoom} style={selectStyle}
            onChange={event => { this.zoom = Number(event.currentTarget.value); this.update(); }}>
            {[1, 2, 3, 4, 6, 8].map(scale => <option key={scale} value={scale}>{scale * 100}%</option>)}
          </select>
        </div>
        <div style={{ overflow: 'auto', maxWidth: '100%', position: 'relative' }}>
          <ScreenCanvas
            brush={this.brush}
            onPlaceCursor={cell => {
              this.cursorColumn = cell.column;
              this.cursorRow = cell.row;
              this.update();
            }}
            onDraw={(document, cell) => this.commitDrawing(document, cell)}
            grid={this.grid}
            zoom={this.zoom}
            selecting={this.selecting}
            selection={this.selection}
            onSelect={area => this.selectArea(area)}
            onMoveSelection={target => this.moveSelection(target)}
            cursorColumn={this.cursorColumn}
            cursorRow={this.cursorRow}
            document={this.document}
            onClearCell={(column, row) => this.clearCell(column, row)}
            onMoveCursor={(deltaColumn, deltaRow) =>
              this.moveCursor(deltaColumn, deltaRow)
            }
            onPaintCell={(column, row) => this.paintCell(column, row)}
            onPickCell={(column, row) => this.pickCell(column, row)}
            onTypeCharacter={(character) => this.typeCharacter(character)}
          />
        </div>
      </div>
    );
  }

  protected renderInspector(): React.ReactNode {
    const cell = getScreenCell(this.document, this.cursorColumn, this.cursorRow);
    return (
      <div style={inspectorStyle}>
        <div style={smallDetailStyle}>
          Cell ${hexByte(cell?.character ?? 32)} / color {cell?.color ?? 0}
        </div>
        <div style={toolRowStyle}>
          <button
            title='Fill screen with selected character'
            style={iconButtonStyle}
            onClick={() => this.fillWithSelection()}
          >
            <span className={codicon('color-mode')} />
          </button>
          <button
            title='Clear screen'
            style={iconButtonStyle}
            onClick={() => this.clearScreen()}
          >
            <span className={codicon('clear-all')} />
          </button>
        </div>
        <div style={colorToolsStyle}>
          {GLOBAL_COLOR_CHOICES.map((choice) => (
            <div key={choice.role} style={colorChoiceStyle}>
              <span style={paintChoiceTextStyle}>
                {choice.label}
                {choice.detail && (
                  <span style={paintChoiceDetailStyle}>{choice.detail}</span>
                )}
              </span>
              {this.renderGlobalColorButton(choice.role, choice.label)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  protected renderTargetPanel(): React.ReactNode {
    return (
      <div style={panelStyle}>
        <div style={sectionTitleStyle}>Target</div>
        <div style={targetGridStyle}>
          {this.renderTargetAddressField(
            'screenAddress',
            'Screen RAM',
            this.screenAddressInput
          )}
          {this.renderTargetAddressField(
            'colorAddress',
            'Color RAM',
            this.colorAddressInput
          )}
          {this.renderTargetAddressField(
            'characterDataAddress',
            'Character data',
            this.characterDataAddressInput
          )}
        </div>
      </div>
    );
  }

  protected renderTargetAddressField(
    field: keyof CommodoreScreenTarget,
    label: string,
    value: string
  ): React.ReactNode {
    return (
      <label style={fieldLabelGridStyle}>
        {label}
        <input
          onBlur={(event) => {
            const address = parseOptionalAddress(event.currentTarget.value);
            if (address !== undefined) {
              this.setTargetValue(field, address);
            }
          }}
          onChange={(event) =>
            this.setTargetInput(field, event.currentTarget.value)
          }
          style={numberInputStyle}
          value={value}
        />
      </label>
    );
  }

  protected renderVicePanel(): React.ReactNode {
    return (
      <div style={panelStyle}>
        <div style={sectionTitleStyle}>VICE</div>
        <label style={fieldLabelGridStyle}>
          Scope
          <select
            onChange={(event) => {
              this.memoryTransferScope = event.currentTarget.value as ScreenViceTransferScope;
              this.update();
            }}
            style={selectStyle}
            value={this.memoryTransferScope}
          >
            <option value='screenAndColor'>Screen + color RAM</option>
            <option value='screen'>Screen RAM</option>
            <option value='color'>Color RAM</option>
            <option value='characterSet'>Character set</option>
            <option value='colors'>VIC colors</option>
            <option value='all'>All screen data</option>
          </select>
        </label>
        <div style={toolRowStyle}>
          <button
            style={commandButtonStyle}
            title='Read the selected screen data from the active stopped debug session'
            onClick={() => this.runViceAction(() => this.readViceMemory())}
          >
            <span className={codicon('cloud-download')} /> Read
          </button>
          <button
            style={commandButtonStyle}
            title='Write the selected screen data to the active stopped debug session'
            onClick={() => this.runViceAction(() => this.writeViceMemory())}
          >
            <span className={codicon('cloud-upload')} /> Write
          </button>
        </div>
        <div style={smallDetailStyle}>{this.viceStatus}</div>
      </div>
    );
  }

  protected renderPaintColorButton(): React.ReactNode {
    const color = C64_COLOR_PALETTE[this.selectedColor];
    return (
      <div style={colorButtonAnchorStyle}>
        <button
          type='button'
          title={`Choose paint color${color ? `: ${color.name}` : ''}`}
          aria-label='Choose paint color'
          onClick={() => this.toggleColorSelector('paint')}
          style={{
            ...paintChoiceSwatchButtonStyle,
            background: color?.hex ?? '#000000'
          }}
        />
        {this.openColorSelector === 'paint' && (
          <>
            <div
              style={colorSelectorBackdropStyle}
              onClick={() => this.closeColorSelector()}
            />
            {this.renderColorSelector(this.selectedColor, index =>
              this.setSelectedColor(index)
            )}
          </>
        )}
      </div>
    );
  }

  protected renderGlobalColorButton(
    role: ScreenColorRole,
    label: string
  ): React.ReactNode {
    const colorIndex = this.document.colors[role];
    const color = C64_COLOR_PALETTE[colorIndex];
    return (
      <div style={colorButtonAnchorStyle}>
        <button
          type='button'
          title={`Choose ${label}${color ? `: ${color.name}` : ''}`}
          aria-label={`Choose ${label} color`}
          onClick={() => this.toggleColorSelector(role)}
          style={{
            ...paintChoiceSwatchButtonStyle,
            background: color?.hex ?? '#000000'
          }}
        />
        {this.openColorSelector === role && (
          <>
            <div
              style={colorSelectorBackdropStyle}
              onClick={() => this.closeColorSelector()}
            />
            {this.renderColorSelector(colorIndex, index =>
              this.setGlobalColor(role, index)
            )}
          </>
        )}
      </div>
    );
  }

  protected renderColorSelector(
    selectedColorIndex: number,
    onSelect: (index: number) => void
  ): React.ReactNode {
    return (
      <div style={colorSelectorPopoverStyle}>
        {C64_COLOR_PALETTE.map((color) => {
          const selected = selectedColorIndex === color.index;
          return (
            <button
              key={color.index}
              type='button'
              title={`${color.index} ${color.name}`}
              aria-label={`${color.name} (${color.index})`}
              onClick={() => onSelect(color.index)}
              style={{
                ...colorSelectorSwatchStyle,
                background: color.hex,
                borderColor: selected
                  ? 'var(--theia-focusBorder)'
                  : 'var(--theia-editorGroup-border)',
                boxShadow: selected
                  ? '0 0 0 1px var(--theia-focusBorder)'
                  : undefined
              }}
            />
          );
        })}
      </div>
    );
  }

  protected renderCharacterTable(): React.ReactNode {
    return (
      <div style={characterTableOuterStyle}>
        <div style={sectionTitleStyle}>Character table · select a screen code</div>
        <div
          style={{
            ...characterTableStyle,
            background: 'var(--theia-editor-background)'
          }}
        >
          {this.document.characterSet.glyphs.map((_glyph, index) => {
            const selected = index === this.selectedCharacter;
            return (
              <button
                key={index}
                title={`$${hexByte(index)} / ${index}`}
                onClick={() => this.selectCharacter(index)}
                style={{
                  ...glyphButtonStyle,
                  boxShadow: selected ? glyphSelectedShadow : undefined,
                  outline: 'none'
                }}
              >
                {this.renderGlyphPreview(index, CHARACTER_TABLE_PIXEL_SIZE, this.selectedColor)}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  protected renderBitmapEditor(): React.ReactNode {
    const font = this.fontUri();
    if (font) {
      return <div style={bitmapEditorStyle}>
        <div style={sectionTitleStyle}>Linked character set</div>
        <div style={smallDetailStyle}>{this.document.characterSet.source}</div>
        {this.fontError && <div role="alert">{this.fontError}</div>}
        <div style={toolRowStyle}>
          <button style={commandButtonStyle} onClick={() => void open(this.opener, font)}>Edit font</button>
          <button style={commandButtonStyle} disabled={!!this.fontError}
            onClick={() => this.markChanged(embedScreenCharacterSet(this.document))}>Embed copy</button>
        </div>
      </div>;
    }
    const columns = this.document.colorMode === 'multicolor' ? 4 : 8;
    return (
      <div style={bitmapEditorStyle}>
        <div style={bitmapEditorHeaderStyle}>
          <div style={sectionTitleStyle}>bitmap editor</div>
          <div style={bitmapPreviewStyle}>
            {this.renderGlyphPreview(this.selectedCharacter, 3, this.selectedColor)}
          </div>
        </div>
        {this.renderGlyphPaintTools()}
        <div
          style={{
            ...bitmapGridStyle,
            gridTemplateColumns: `repeat(${columns}, ${
              this.document.colorMode === 'multicolor'
                ? BITMAP_PIXEL_SIZE * 2
                : BITMAP_PIXEL_SIZE
            }px)`
          }}
        >
          {Array.from({ length: 8 }, (_, y) =>
            Array.from({ length: columns }, (_unused, x) => {
              const value = this.document.colorMode === 'multicolor'
                ? getMulticolorValue(this.document, this.selectedCharacter, x, y)
                : getHiresValue(this.document, this.selectedCharacter, x, y);
              return (
                <button
                  key={`${x}:${y}`}
                  title={`${x},${y}`}
                  onClick={() => {
                    if (this.document.colorMode === 'multicolor') {
                      this.paintMulticolorGlyphPixel(x, y);
                    } else {
                      this.paintHiresGlyphPixel(x, y);
                    }
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    if (this.document.colorMode === 'multicolor') {
                      this.markChanged(
                        setScreenMulticolorPixel(
                          this.document,
                          this.selectedCharacter,
                          x,
                          y,
                          0
                        )
                      );
                    } else {
                      this.markChanged(
                        setScreenHiresPixel(
                          this.document,
                          this.selectedCharacter,
                          x,
                          y,
                          false
                        )
                      );
                    }
                  }}
                  style={{
                    ...bitmapPixelStyle,
                    background: this.pixelColor(value, this.selectedColor),
                    width: `${this.document.colorMode === 'multicolor'
                      ? BITMAP_PIXEL_SIZE * 2
                      : BITMAP_PIXEL_SIZE}px`
                  }}
                />
              );
            })
          )}
        </div>
        <div style={bitmapToolRowStyle}>
          <button
            title='Flip horizontally'
            style={iconButtonStyle}
            onClick={() => this.flipSelectedGlyphHorizontally()}
          >
            <span className={codicon('split-horizontal')} />
          </button>
          <button
            title='Flip vertically'
            style={iconButtonStyle}
            onClick={() => this.flipSelectedGlyphVertically()}
          >
            <span className={codicon('split-vertical')} />
          </button>
          <button
            title='Invert'
            style={iconButtonStyle}
            onClick={() => this.invertSelectedGlyph()}
          >
            <span className={codicon('color-mode')} />
          </button>
          <button
            title='Clear character'
            style={iconButtonStyle}
            onClick={() => this.clearSelectedGlyph()}
          >
            <span className={codicon('clear-all')} />
          </button>
          <button
            title='Shift left'
            style={iconButtonStyle}
            onClick={() => this.shiftSelectedGlyph(-1, 0)}
          >
            <span className={codicon('arrow-left')} />
          </button>
          <button
            title='Shift right'
            style={iconButtonStyle}
            onClick={() => this.shiftSelectedGlyph(1, 0)}
          >
            <span className={codicon('arrow-right')} />
          </button>
          <button
            title='Shift up'
            style={iconButtonStyle}
            onClick={() => this.shiftSelectedGlyph(0, -1)}
          >
            <span className={codicon('arrow-up')} />
          </button>
          <button
            title='Shift down'
            style={iconButtonStyle}
            onClick={() => this.shiftSelectedGlyph(0, 1)}
          >
            <span className={codicon('arrow-down')} />
          </button>
        </div>
      </div>
    );
  }

  protected renderGlyphPaintTools(): React.ReactNode {
    const choices = this.document.colorMode === 'multicolor'
      ? [
          { value: 0, label: 'BG', color: this.document.colors.background },
          { value: 1, label: 'M1', color: this.document.colors.multicolor1 },
          { value: 2, label: 'M2', color: this.document.colors.multicolor2 },
          { value: 3, label: 'char', color: this.selectedColor }
        ]
      : [
          { value: 0, label: 'BG', color: this.document.colors.background },
          { value: 1, label: 'char', color: this.selectedColor }
        ];
    return (
      <div style={bitmapPaintToolsStyle}>
        {choices.map((choice) => {
          const selected = choice.value === this.glyphPaintValue;
          const color = C64_COLOR_PALETTE[choice.color & 0x0f];
          return (
            <button
              key={choice.value}
              style={{
                ...bitmapPaintButtonStyle,
                borderColor: selected
                  ? 'var(--theia-focusBorder)'
                  : 'var(--theia-editorGroup-border)'
              }}
              title={`Paint glyph pixels with ${glyphPaintChoiceTooltip(choice.label)}`}
              onClick={() => this.setGlyphPaintValue(choice.value)}
            >
              <span
                style={{
                  ...bitmapPaintSwatchStyle,
                  background: color?.hex ?? '#000000'
                }}
              />
              <span>{choice.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  protected renderGlyphPreview(
    glyphIndex: number,
    pixelSize: number,
    color: number
  ): React.ReactNode {
    const columns = this.document.colorMode === 'multicolor' ? 4 : 8;
    return (
      <div
        style={{
          display: 'grid',
          gap: 0,
          gridTemplateColumns: `repeat(${columns}, ${pixelSize *
            (this.document.colorMode === 'multicolor' ? 2 : 1)}px)`
        }}
      >
        {Array.from({ length: 8 }, (_, y) =>
          Array.from({ length: columns }, (_unused, x) => {
            const value = this.document.colorMode === 'multicolor'
              ? getMulticolorValue(this.document, glyphIndex, x, y)
              : getHiresValue(this.document, glyphIndex, x, y);
            return (
              <span
                key={`${x}:${y}`}
                style={{
                  background: this.pixelColor(value, color),
                  display: 'block',
                  height: `${pixelSize}px`,
                  width: `${pixelSize *
                    (this.document.colorMode === 'multicolor' ? 2 : 1)}px`
                }}
              />
            );
          })
        )}
      </div>
    );
  }

  protected pixelColor(value: number, color: number): string {
    const colorIndex = this.document.colorMode === 'multicolor'
      ? [
          this.document.colors.background,
          this.document.colors.multicolor1,
          this.document.colors.multicolor2,
          color
        ][value] ?? this.document.colors.background
      : value === 0
        ? this.document.colors.background
        : color;
    return C64_COLOR_PALETTE[colorIndex]?.hex ?? '#000000';
  }
}

interface ScreenCanvasProps {
  readonly brush?: ScreenBrush;
  readonly onPlaceCursor: (cell: CellPosition) => void;
  readonly zoom: number;
  readonly grid: boolean;
  readonly onDraw: (document: CommodoreScreenDocument, cell: CellPosition) => void;
  readonly selecting: boolean;
  readonly selection?: ScreenSelection;
  readonly onSelect: (area?: ScreenArea) => void;
  readonly onMoveSelection: (target: ScreenArea) => void;
  readonly document: CommodoreScreenDocument;
  readonly cursorColumn: number;
  readonly cursorRow: number;
  readonly onPaintCell: (column: number, row: number) => void;
  readonly onPickCell: (column: number, row: number) => void;
  readonly onClearCell: (column: number, row: number) => void;
  readonly onMoveCursor: (deltaColumn: number, deltaRow: number) => void;
  readonly onTypeCharacter: (character: number) => void;
}

interface CanvasGesture {
  pointer: number;
  start: CellPosition;
  end: CellPosition;
  document: CommodoreScreenDocument;
  source?: ScreenSelection;
  drawing?: CommodoreScreenDocument;
  brush?: ScreenBrush;
}

function extendGesture(drag: CanvasGesture, end: CellPosition): CanvasGesture {
  const { brush } = drag;
  if (end.column === drag.end.column && end.row === drag.end.row) return drag;
  if (!brush || !drag.drawing) return { ...drag, end };
  if (brush.tool === 'fill' || brush.tool === 'replace') return drag;
  const freehand = brush.tool === 'pencil' || brush.tool === 'eraser';
  const drawing = freehand
    ? drawCells(drag.drawing, brush, drag.end, end)
    : drawCells(drag.document, brush, drag.start, end);
  return { ...drag, end, drawing };
}

function gestureArea(drag: CanvasGesture): ScreenArea {
  return drag.source
    ? dragArea(drag.document, drag.source, drag.start, drag.end)
    : areaBetween(drag.start, drag.end);
}

function ScreenCanvas(props: ScreenCanvasProps): React.ReactElement {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [gesture, setGesture] = React.useState<CanvasGesture>();
  const drag = gesture?.document === props.document ? gesture : undefined;
  const width = screenCanvasWidth(props.document);
  const height = screenCanvasHeight(props.document);

  const selection = React.useMemo(() => drag && !drag.drawing ? gestureArea(drag) : props.selection,
    [drag, props.selection]);
  const outline = selection ?? {
    column: drag?.end.column ?? props.cursorColumn, row: drag?.end.row ?? props.cursorRow, width: 1, height: 1
  };
  const outlineRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!canvasRef.current) return;
    const preview = drag?.source && selection ? moveArea(props.document, drag.source, selection).document
      : drag?.drawing ?? props.document;
    drawScreenCanvas(canvasRef.current, preview, props.grid);
  }, [props.document, props.grid, drag, selection]);

  React.useEffect(() => {
    if (drag || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const flash = outlineRef.current?.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0, offset: 0.7 }, { opacity: 0 }],
      { duration: 1000, iterations: Infinity }
    );
    return () => flash?.cancel();
  }, [drag, outline.column, outline.row, outline.width, outline.height]);

  React.useEffect(() => {
    if (!drag && !props.selecting) return;
    const editor = canvasRef.current?.closest('.cc-screen-editor');
    // Theia handles Escape at document capture time, before canvas keydown.
    // Reserve it only while this editor has a selection or drag to cancel.
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof HTMLElement) ||
          !editor?.contains(event.target) || event.target.matches('input, textarea, select')) return;
      event.preventDefault();
      event.stopPropagation();
      if (drag) setGesture(undefined);
      else props.onSelect();
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [drag, props.selecting, props.onSelect]);

  return (
    <>
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      tabIndex={0}
      role='application'
      aria-label='Commodore screen editor canvas'
      title='Click to paint, right-click to sample, Shift-drag to select, drag a selection to move'
      onPointerDown={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        const cell = cellFromPointerEvent(event, props.document);
        if (!cell || drag) return;
        event.preventDefault();
        if (event.button === 2 || event.altKey) {
          props.onPickCell(cell.column, cell.row);
        } else if (event.button === 0) {
          const selecting = props.selecting || event.shiftKey;
          const brush = selecting ? undefined : props.brush;
          if (!selecting && !brush) {
            props.onPlaceCursor(cell);
            return;
          }
          const source = !event.shiftKey && props.selection && containsCell(props.selection, cell)
            ? props.selection : undefined;
          event.currentTarget.setPointerCapture(event.pointerId);
          setGesture({
            pointer: event.pointerId, document: props.document, start: cell, end: cell, source,
            brush, drawing: brush && drawCells(props.document, brush, cell, cell)
          });
        }
      }}
      onPointerMove={event => {
        if (!drag || event.pointerId !== drag.pointer) return;
        // Scroll the canvas, not the whole editor, when dragging past its viewport.
        const viewport = event.currentTarget.parentElement!;
        const bounds = viewport.getBoundingClientRect();
        viewport.scrollTop += event.clientY - Math.max(bounds.top, Math.min(bounds.bottom, event.clientY));
        viewport.scrollLeft += event.clientX - Math.max(bounds.left, Math.min(bounds.right, event.clientX));
        const end = cellFromPointerEvent(event, props.document, true)!;
        setGesture(active => active && extendGesture(active, end));
      }}
      onPointerUp={event => {
        if (!drag || event.pointerId !== drag.pointer) return;
        const end = cellFromPointerEvent(event, props.document, true)!;
        const result = extendGesture(drag, end);
        setGesture(undefined);
        if (result.drawing) props.onDraw(result.drawing, result.end);
        else if (result.source) props.onMoveSelection(gestureArea(result));
        else props.onSelect(gestureArea(result));
      }}
      onLostPointerCapture={() => setGesture(undefined)}
      onPointerCancel={() => setGesture(undefined)}
      onContextMenu={(event) => {
        const cell = cellFromPointerEvent(event, props.document);
        if (cell) {
          event.preventDefault();
          props.onPickCell(cell.column, cell.row);
        }
      }}
      onKeyDown={(event) => {
        if (handleScreenCanvasKey(event, props)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      style={{
        ...screenCanvasStyle,
        touchAction: 'none',
        cursor: drag?.source ? 'grabbing' : !props.brush && !props.selecting ? 'text' : 'crosshair',
        aspectRatio: `${width} / ${height}`,
        width: `${width * props.zoom}px`
      }}
    />
    <div ref={outlineRef} aria-hidden="true" className="cc-screen-outline" style={{
      position: 'absolute', pointerEvents: 'none', mixBlendMode: 'difference',
      outline: selection ? '1px dashed white' : '1px solid white',
      left: (SCREEN_BORDER_X + outline.column * CHARACTER_WIDTH) * props.zoom,
      top: (SCREEN_BORDER_Y + outline.row * CHARACTER_HEIGHT) * props.zoom,
      width: outline.width * CHARACTER_WIDTH * props.zoom,
      height: outline.height * CHARACTER_HEIGHT * props.zoom
    }} />
    </>
  );
}

function handleScreenCanvasKey(
  event: React.KeyboardEvent<HTMLCanvasElement>,
  props: ScreenCanvasProps
): boolean {
  // Let Theia route accelerator keys to the active editor.
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return false;
  switch (event.key) {
    case 'ArrowLeft':
      props.onMoveCursor(-1, 0);
      return true;
    case 'ArrowRight':
      props.onMoveCursor(1, 0);
      return true;
    case 'ArrowUp':
      props.onMoveCursor(0, -1);
      return true;
    case 'ArrowDown':
      props.onMoveCursor(0, 1);
      return true;
    case 'Enter':
      props.onPaintCell(props.cursorColumn, props.cursorRow);
      return true;
    case ' ':
      props.onTypeCharacter(32);
      return true;
    case 'Backspace':
    case 'Delete':
      props.onClearCell(props.cursorColumn, props.cursorRow);
      return true;
    default: {
      const character = printableToScreenCode(event.key);
      if (character === undefined) {
        return false;
      }
      props.onTypeCharacter(character);
      return true;
    }
  }
}

function printableToScreenCode(value: string): number | undefined {
  if (value.length !== 1) {
    return undefined;
  }
  if (value === '@') {
    return 0;
  }
  if (/^[a-z]$/iu.test(value)) {
    return value.toUpperCase().charCodeAt(0) - 64;
  }
  const code = value.charCodeAt(0);
  if (code >= 32 && code <= 63) {
    return code;
  }
  if (code >= 91 && code <= 95) {
    return code - 64;
  }
  return undefined;
}

function glyphPaintChoiceTooltip(label: string): string {
  switch (label) {
    case 'BG':
      return 'the background color';
    case 'M1':
      return 'multicolor 1';
    case 'M2':
      return 'multicolor 2';
    case 'char':
      return 'the selected character color';
    default:
      return label;
  }
}

function drawScreenCanvas(
  canvas: HTMLCanvasElement,
  document: CommodoreScreenDocument,
  grid: boolean
): void {
  const context = canvas.getContext('2d');
  if (!context) {
    return;
  }
  context.imageSmoothingEnabled = false;
  context.fillStyle = paletteColor(document.colors.border);
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = paletteColor(document.colors.background);
  context.fillRect(
    SCREEN_BORDER_X,
    SCREEN_BORDER_Y,
    document.geometry.columns * CHARACTER_WIDTH,
    document.geometry.rows * CHARACTER_HEIGHT
  );

  document.cells.forEach((cell, index) => {
    const column = index % document.geometry.columns;
    const row = Math.floor(index / document.geometry.columns);
    drawScreenGlyph(
      context,
      document,
      cell.character,
      cell.color,
      SCREEN_BORDER_X + column * CHARACTER_WIDTH,
      SCREEN_BORDER_Y + row * CHARACTER_HEIGHT
    );
  });

  if (grid) {
    context.save();
    context.fillStyle = 'rgba(128,128,128,0.4)';
    const w = document.geometry.columns * CHARACTER_WIDTH;
    const h = document.geometry.rows * CHARACTER_HEIGHT;
    for (let x = 0; x <= w; x += CHARACTER_WIDTH) {
      context.fillRect(SCREEN_BORDER_X + x, SCREEN_BORDER_Y, 1, h);
    }
    for (let y = 0; y <= h; y += CHARACTER_HEIGHT) {
      context.fillRect(SCREEN_BORDER_X, SCREEN_BORDER_Y + y, w, 1);
    }
    context.restore();
  }
}

function drawScreenGlyph(
  context: CanvasRenderingContext2D,
  document: CommodoreScreenDocument,
  character: number,
  color: number,
  x: number,
  y: number
): void {
  if (document.colorMode === 'multicolor') {
    for (let row = 0; row < CHARACTER_HEIGHT; row += 1) {
      const byte = getScreenGlyphByte(document, character, row);
      for (let pair = 0; pair < 4; pair += 1) {
        const value = (byte >> ((3 - pair) * 2)) & 0x03;
        context.fillStyle = screenPixelColor(document, value, color);
        context.fillRect(x + pair * 2, y + row, 2, 1);
      }
    }
    return;
  }

  for (let row = 0; row < CHARACTER_HEIGHT; row += 1) {
    const byte = getScreenGlyphByte(document, character, row);
    for (let bit = 0; bit < CHARACTER_WIDTH; bit += 1) {
      const enabled = (byte & (1 << (7 - bit))) !== 0;
      context.fillStyle = enabled
        ? paletteColor(color)
        : paletteColor(document.colors.background);
      context.fillRect(x + bit, y + row, 1, 1);
    }
  }
}

function cellFromPointerEvent(
  event: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>,
  document: CommodoreScreenDocument,
  clamp = false
): CellPosition | undefined {
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left - canvas.clientLeft) * (canvas.width / canvas.clientWidth);
  const y = (event.clientY - rect.top - canvas.clientTop) * (canvas.height / canvas.clientHeight);
  const screenX = x - SCREEN_BORDER_X;
  const screenY = y - SCREEN_BORDER_Y;
  const column = Math.floor(screenX / CHARACTER_WIDTH);
  const row = Math.floor(screenY / CHARACTER_HEIGHT);
  if (clamp) return {
    column: Math.max(0, Math.min(document.geometry.columns - 1, column)),
    row: Math.max(0, Math.min(document.geometry.rows - 1, row))
  };
  if (
    column < 0 ||
    column >= document.geometry.columns ||
    row < 0 ||
    row >= document.geometry.rows
  ) {
    return undefined;
  }
  return { column, row };
}

function screenPixelColor(
  document: CommodoreScreenDocument,
  value: number,
  color: number
): string {
  const colorIndex = [
    document.colors.background,
    document.colors.multicolor1,
    document.colors.multicolor2,
    color
  ][value] ?? document.colors.background;
  return paletteColor(colorIndex);
}

function getHiresValue(
  document: CommodoreScreenDocument,
  glyphIndex: number,
  x: number,
  y: number
): number {
  return (getScreenGlyphByte(document, glyphIndex, y) & (1 << (7 - x))) ? 1 : 0;
}

function getMulticolorValue(
  document: CommodoreScreenDocument,
  glyphIndex: number,
  x: number,
  y: number
): number {
  return (getScreenGlyphByte(document, glyphIndex, y) >> ((3 - x) * 2)) & 0x03;
}

async function readScreenCharacterSetMemory(
  session: DebugSession,
  startAddress: number,
  count: number
): Promise<Uint8Array> {
  const ramBankId = await resolveViceRamBankId(session);
  const bytes = new Uint8Array(count);
  let offset = 0;

  while (offset < count) {
    const address = startAddress + offset;
    const romByte = c64VicCharacterRomByte(address);
    if (romByte !== undefined) {
      bytes[offset] = romByte;
      offset += 1;
      continue;
    }

    let length = 1;
    while (
      offset + length < count &&
      c64VicCharacterRomByte(startAddress + offset + length) === undefined
    ) {
      length += 1;
    }

    const ramBytes = await readViceMemory(
      session,
      address,
      length,
      {
        sideEffects: false,
        ...(ramBankId === undefined ? {} : { bankId: ramBankId })
      }
    );
    bytes.set(ramBytes.subarray(0, length), offset);
    offset += length;
  }

  return bytes;
}

async function resolveViceRamBankId(
  session: DebugSession
): Promise<number | undefined> {
  try {
    const response = await session.sendCustomRequest(
      'commodore-vice/banksAvailable',
      {}
    );
    const body = response.body as { banks?: ViceMemoryBank[] } | undefined;
    return findMemoryBankId(body?.banks ?? [], 'ram') ?? C64_RAM_BANK;
  } catch (_error) {
    return C64_RAM_BANK;
  }
}

function c64VicCharacterRomByte(address: number): number | undefined {
  const offset = c64VicCharacterRomOffset(address);
  if (offset === undefined) {
    return undefined;
  }
  const characterSet = c64VicCharacterRomSetFromOffset(offset);
  return c64CharacterSetBytes(characterSet)[offset % CHARACTER_SET_BYTE_COUNT];
}

function characterSetMemorySource(address: number): string {
  return c64VicCharacterRomOffset(address) === undefined
    ? 'character'
    : 'C64 character ROM';
}

function c64VicCharacterRomOffset(address: number): number | undefined {
  const normalized = address & 0xffff;
  if (normalized >= 0x1000 && normalized < 0x2000) {
    return normalized - 0x1000;
  }
  if (normalized >= 0x9000 && normalized < 0xa000) {
    return normalized - 0x9000;
  }
  return undefined;
}

function c64VicCharacterRomSetFromOffset(
  offset: number
): MemoryCharacterSet {
  return offset < CHARACTER_SET_BYTE_COUNT ? 'upper' : 'lower';
}

function findMemoryBankId(
  banks: readonly ViceMemoryBank[],
  name: string
): number | undefined {
  return banks.find((bank) => normalizeBankName(bank.name) === name)?.id;
}

function normalizeBankName(name: string): string {
  return name.replace(/^\*+/u, '').trim().toLowerCase();
}

function reverseBits(value: number): number {
  let result = 0;
  for (let bit = 0; bit < 8; bit += 1) {
    result = (result << 1) | ((value >> bit) & 1);
  }
  return result;
}

function reverseMulticolorPairs(value: number): number {
  return ((value & 0x03) << 6) |
    ((value & 0x0c) << 2) |
    ((value & 0x30) >> 2) |
    ((value & 0xc0) >> 6);
}

function paletteColor(index: number): string {
  return C64_COLOR_PALETTE[index & 0x0f]?.hex ?? '#000000';
}

function screenCanvasWidth(document: CommodoreScreenDocument): number {
  return document.geometry.columns * CHARACTER_WIDTH + SCREEN_BORDER_X * 2;
}

function screenCanvasHeight(document: CommodoreScreenDocument): number {
  return document.geometry.rows * CHARACTER_HEIGHT + SCREEN_BORDER_Y * 2;
}

function applyVicColorBytes(
  document: CommodoreScreenDocument,
  bytes: Uint8Array
): CommodoreScreenDocument {
  if (bytes.length < VIC_COLOR_REGISTER_COUNT) {
    return document;
  }
  return {
    ...document,
    colors: {
      ...document.colors,
      border: bytes[0] & 0x0f,
      background: bytes[1] & 0x0f,
      multicolor1: bytes[2] & 0x0f,
      multicolor2: bytes[3] & 0x0f
    }
  };
}

function sameScreenTarget(
  left: CommodoreScreenTarget,
  right: CommodoreScreenTarget
): boolean {
  return left.screenAddress === right.screenAddress &&
    left.colorAddress === right.colorAddress &&
    left.characterDataAddress === right.characterDataAddress;
}

function hexByte(value: number): string {
  return (value & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const CHARACTER_WIDTH = 8;
const CHARACTER_HEIGHT = 8;
const CHARACTER_SET_BYTE_COUNT = 2048;
const C64_RAM_BANK = 1;
const VIC_COLOR_REGISTER_ADDRESS = 0xd020;
const VIC_COLOR_REGISTER_COUNT = 4;
const SCREEN_BORDER_X = 8;
const SCREEN_BORDER_Y = 8;
const BITMAP_PIXEL_SIZE = 28;
const CHARACTER_TABLE_PIXEL_SIZE = 2;
const CHARACTER_TABLE_CELL_SIZE = CHARACTER_TABLE_PIXEL_SIZE * 8;
const CHARACTER_TABLE_GRID_GAP = 2;
const glyphSelectedShadow =
  '0 0 0 1px var(--theia-focusBorder), inset 0 0 0 0.5px var(--theia-focusBorder)';

const rootStyle: React.CSSProperties = {
  background: 'var(--theia-editor-background)',
  color: 'var(--theia-editor-foreground)',
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  minHeight: 0
};

const loadingStyle: React.CSSProperties = {
  color: 'var(--theia-descriptionForeground)',
  padding: '16px'
};

const toolbarStyle: React.CSSProperties = {
  alignItems: 'center',
  background: 'var(--theia-editorWidget-background)',
  borderBottom: '1px solid var(--theia-editorGroup-border)',
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px',
  padding: '8px'
};

const bodyStyle: React.CSSProperties = {
  display: 'grid',
  flex: 1,
  gap: '12px',
  gridTemplateColumns: 'minmax(360px, 1fr) minmax(280px, 420px)',
  minHeight: 0,
  overflow: 'hidden',
  padding: '12px'
};

const screenSectionStyle: React.CSSProperties = {
  minHeight: 0,
  overflow: 'auto'
};

const toolsSectionStyle: React.CSSProperties = {
  alignContent: 'start',
  display: 'grid',
  gap: '12px',
  gridTemplateRows: 'max-content max-content minmax(0, 1fr)',
  minHeight: 0,
  overflow: 'auto'
};

const screenPanelStyle: React.CSSProperties = {
  display: 'grid',
  gap: '8px',
  justifyItems: 'start',
  gridTemplateRows: 'auto auto minmax(0, 1fr)',
  gridTemplateColumns: 'minmax(0, 1fr)',
  height: '100%'
};

const screenStatusStyle: React.CSSProperties = {
  color: 'var(--theia-descriptionForeground)',
  display: 'flex',
  flexWrap: 'wrap',
  fontSize: '12px',
  gap: '12px'
};

function toolStyle(active: boolean, icon = false): React.CSSProperties {
  const base = icon ? iconButtonStyle : commandButtonStyle;
  return active ? {
    ...base,
    background: 'var(--theia-button-background)',
    color: 'var(--theia-button-foreground)',
    borderColor: 'var(--theia-focusBorder)'
  } : base;
}

const screenCanvasStyle: React.CSSProperties = {
  display: 'block',
  height: 'auto',
  imageRendering: 'pixelated',
  outline: 'none'
};

const inspectorStyle: React.CSSProperties = {
  alignContent: 'start',
  border: '1px solid var(--theia-editorGroup-border)',
  display: 'grid',
  gap: '10px',
  padding: '10px'
};

const panelStyle: React.CSSProperties = {
  alignContent: 'start',
  border: '1px solid var(--theia-editorGroup-border)',
  display: 'grid',
  gap: '10px',
  padding: '10px'
};

const smallDetailStyle: React.CSSProperties = {
  color: 'var(--theia-descriptionForeground)',
  fontSize: '12px'
};

const toolRowStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '6px'
};

const targetGridStyle: React.CSSProperties = {
  display: 'grid',
  gap: '8px',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))'
};

const fieldLabelGridStyle: React.CSSProperties = {
  color: 'var(--theia-descriptionForeground)',
  display: 'grid',
  fontSize: '11px',
  gap: '4px'
};

const numberInputStyle: React.CSSProperties = {
  background: 'var(--theia-input-background)',
  border: '1px solid var(--theia-input-border, var(--theia-editorGroup-border))',
  color: 'var(--theia-input-foreground)',
  minHeight: '24px',
  minWidth: 0,
  padding: '2px 6px'
};

const colorToolsStyle: React.CSSProperties = {
  display: 'grid',
  gap: '8px',
  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))'
};

const colorChoiceStyle: React.CSSProperties = {
  alignItems: 'center',
  display: 'grid',
  gap: '6px',
  gridTemplateColumns: 'minmax(64px, 1fr) 42px',
  minHeight: '28px'
};

const paintChoiceTextStyle: React.CSSProperties = {
  color: 'var(--theia-editor-foreground)',
  fontSize: '12px',
  lineHeight: 1.2
};

const paintChoiceDetailStyle: React.CSSProperties = {
  color: 'var(--theia-descriptionForeground)',
  display: 'block',
  fontSize: '11px'
};

const colorButtonAnchorStyle: React.CSSProperties = {
  position: 'relative'
};

const paintChoiceSwatchButtonStyle: React.CSSProperties = {
  border: '1px solid var(--theia-editorGroup-border)',
  borderRadius: '2px',
  boxSizing: 'border-box',
  height: '24px',
  width: '36px'
};

const colorSelectorBackdropStyle: React.CSSProperties = {
  bottom: 0,
  left: 0,
  position: 'fixed',
  right: 0,
  top: 0,
  zIndex: 10
};

const colorSelectorPopoverStyle: React.CSSProperties = {
  background: 'var(--theia-editorWidget-background)',
  border: '1px solid var(--theia-editorGroup-border)',
  boxShadow: '0 4px 14px rgba(0, 0, 0, 0.35)',
  display: 'grid',
  gap: '4px',
  gridTemplateColumns: 'repeat(4, 22px)',
  padding: '6px',
  position: 'absolute',
  right: 0,
  top: '28px',
  zIndex: 20
};

const colorSelectorSwatchStyle: React.CSSProperties = {
  border: '1px solid var(--theia-editorGroup-border)',
  boxSizing: 'border-box',
  height: '22px',
  padding: 0,
  width: '22px'
};

const characterTableOuterStyle: React.CSSProperties = {
  minHeight: 0,
  overflow: 'auto'
};

const bitmapEditorStyle: React.CSSProperties = {
  alignContent: 'start',
  border: '1px solid var(--theia-editorGroup-border)',
  display: 'grid',
  gap: '8px',
  justifyItems: 'start',
  padding: '10px'
};

const bitmapEditorHeaderStyle: React.CSSProperties = {
  alignItems: 'center',
  display: 'flex',
  gap: '10px',
  justifyContent: 'space-between',
  width: '100%'
};

const bitmapPreviewStyle: React.CSSProperties = {
  background: 'rgba(127, 127, 127, 0.08)',
  padding: '3px'
};

const bitmapPaintToolsStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '6px'
};

const bitmapPaintButtonStyle: React.CSSProperties = {
  alignItems: 'center',
  background: 'var(--theia-button-secondaryBackground)',
  border: '1px solid var(--theia-editorGroup-border)',
  borderRadius: '2px',
  color: 'var(--theia-button-secondaryForeground)',
  display: 'inline-flex',
  fontSize: '11px',
  gap: '5px',
  minHeight: '24px',
  padding: '2px 6px'
};

const bitmapPaintSwatchStyle: React.CSSProperties = {
  border: '1px solid rgba(127, 127, 127, 0.45)',
  boxSizing: 'border-box',
  display: 'inline-block',
  height: '14px',
  width: '14px'
};

const bitmapGridStyle: React.CSSProperties = {
  display: 'grid',
  gap: '1px',
  width: 'max-content'
};

const bitmapPixelStyle: React.CSSProperties = {
  border: 0,
  borderRadius: 0,
  boxShadow: 'inset 0 0 0 0.5px rgba(0, 0, 0, 0.3)',
  boxSizing: 'border-box',
  height: `${BITMAP_PIXEL_SIZE}px`,
  padding: 0
};

const bitmapToolRowStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '6px'
};

const sectionTitleStyle: React.CSSProperties = {
  color: 'var(--theia-descriptionForeground)',
  fontSize: '12px',
  marginBottom: '6px'
};

const characterTableStyle: React.CSSProperties = {
  display: 'grid',
  gap: `${CHARACTER_TABLE_GRID_GAP}px`,
  gridTemplateColumns: `repeat(16, ${CHARACTER_TABLE_CELL_SIZE}px)`,
  width: 'max-content'
};

const glyphButtonStyle: React.CSSProperties = {
  alignItems: 'center',
  background: 'rgba(127, 127, 127, 0.08)',
  border: 0,
  borderRadius: 0,
  display: 'flex',
  height: `${CHARACTER_TABLE_CELL_SIZE}px`,
  justifyContent: 'center',
  padding: 0,
  width: `${CHARACTER_TABLE_CELL_SIZE}px`
};

const commandButtonStyle: React.CSSProperties = {
  alignItems: 'center',
  background: 'var(--theia-button-secondaryBackground)',
  border: '1px solid var(--theia-button-border, transparent)',
  borderRadius: '2px',
  color: 'var(--theia-button-secondaryForeground)',
  display: 'inline-flex',
  gap: '5px',
  minHeight: '28px',
  padding: '3px 9px'
};

const fieldLabelStyle: React.CSSProperties = {
  alignItems: 'center',
  color: 'var(--theia-descriptionForeground)',
  display: 'inline-flex',
  fontSize: '12px',
  gap: '6px'
};

const selectStyle: React.CSSProperties = {
  background: 'var(--theia-dropdown-background)',
  border: '1px solid var(--theia-dropdown-border)',
  color: 'var(--theia-dropdown-foreground)',
  minHeight: '28px'
};

const iconButtonStyle: React.CSSProperties = {
  alignItems: 'center',
  background: 'var(--theia-button-secondaryBackground)',
  border: '1px solid var(--theia-button-border, transparent)',
  borderRadius: '2px',
  color: 'var(--theia-button-secondaryForeground)',
  display: 'inline-flex',
  height: '28px',
  justifyContent: 'center',
  padding: 0,
  width: '32px'
};
