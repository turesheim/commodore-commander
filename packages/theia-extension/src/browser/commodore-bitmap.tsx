import * as React from 'react';
import {
  ApplicationShell, codicon, defaultHandlerPriority, OpenHandler, ReactWidget,
  Saveable, WidgetManager, CommonMenus
} from '@theia/core/lib/browser';
import { CommandRegistry, Emitter, MenuModelRegistry, MessageService } from '@theia/core/lib/common';
import { BinaryBuffer } from '@theia/core/lib/common/buffer';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { C64_COLOR_PALETTE as palette } from '../common/commodore-character-set-format';
import {
  BitmapImage, bitmapCell, bitmapColor, bitmapSlot, blankBitmap, exportKoala,
  importKoala, paintBitmap, parseBitmap, serializeBitmap, setBitmapColor
} from '../common/commodore-bitmap-format';

export const BITMAP_EDITOR = 'commodore-commander.bitmap';
const filters = { 'C64 Multicolor Bitmap': ['bitmap'] };
const koalaFilters = { 'Koala Painter': ['koa', 'kla'] };

@injectable()
export class BitmapContribution implements OpenHandler {
  readonly id = BITMAP_EDITOR;
  readonly label = 'C64 Bitmap Editor';
  @inject(ApplicationShell) private readonly shell!: ApplicationShell;
  @inject(WidgetManager) private readonly widgets!: WidgetManager;
  @inject(FileDialogService) private readonly dialogs!: FileDialogService;
  @inject(FileService) private readonly files!: FileService;
  @inject(WorkspaceService) private readonly workspace!: WorkspaceService;
  @inject(MessageService) private readonly messages!: MessageService;

  canHandle(uri: URI): number {
    return uri.scheme === 'file' && uri.path.ext.toLowerCase() === '.bitmap' ? defaultHandlerPriority + 20 : 0;
  }

  async open(uri: URI): Promise<BitmapWidget> {
    const widget = await this.widgets.getOrCreateWidget<BitmapWidget>(BITMAP_EDITOR, { kind: 'navigatable', uri: uri.toString() });
    if (!widget.isAttached) await this.shell.addWidget(widget, { area: 'main' });
    await this.shell.activateWidget(widget.id);
    return widget;
  }

  registerCommands(commands: CommandRegistry): void {
    commands.registerCommand({ id: BITMAP_EDITOR + '.new', category: 'Commodore Commander', label: 'New Bitmap' },
      { execute: () => this.create(false) });
    commands.registerCommand({ id: BITMAP_EDITOR + '.import', category: 'Commodore Commander', label: 'Import Koala Picture' },
      { execute: () => this.create(true) });
  }

  registerMenus(menus: MenuModelRegistry): void {
    menus.registerMenuAction(CommonMenus.FILE_NEW_CONTRIBUTIONS,
      { commandId: BITMAP_EDITOR + '.new', label: 'New Bitmap', order: '8' });
  }

  private async create(fromKoala: boolean): Promise<void> {
    try {
      let root = (await this.workspace.roots)[0];
      let image = blankBitmap();
      let name = 'untitled';
      if (fromKoala) {
        const source = await this.dialogs.showOpenDialog({
          title: 'Import Koala Picture', filters: koalaFilters, canSelectFiles: true, canSelectFolders: false
        }, root);
        if (!source) return;
        image = importKoala((await this.files.readFile(source)).value.buffer);
        name = source.path.name;
        root = await this.files.resolve(source.parent);
      }
      const target = await this.dialogs.showSaveDialog({
        title: 'New Bitmap', filters, inputValue: name + '.bitmap'
      }, root);
      if (!target) return;
      const uri = target.path.ext.toLowerCase() === '.bitmap' ? target : target.withPath(target.path + '.bitmap');
      await this.files.createFile(uri, BinaryBuffer.fromString(serializeBitmap(image)), { overwrite: false });
      await this.open(uri);
    } catch (error) {
      this.messages.error('Could not create bitmap: ' + String(error));
    }
  }
}

@injectable()
export class BitmapWidget extends ReactWidget {
  @inject(FileService) private readonly files!: FileService;
  @inject(FileDialogService) private readonly dialogs!: FileDialogService;
  private uri!: URI;
  private image!: BitmapImage;
  private saved!: Uint8Array;
  private readonly changed = new Emitter<void>();
  private readonly dirty = new Emitter<void>();
  private readonly history: Uint8Array[] = [];
  private readonly future: Uint8Array[] = [];
  private readonly canvas = React.createRef<HTMLCanvasElement>();
  private zoom = 2;
  private cell = 0;
  private slot = 1;
  private select = false;
  private previous?: [number, number];
  readonly saveable: Saveable;

  constructor() {
    super();
    this.toDispose.push(this.changed);
    this.toDispose.push(this.dirty);
    const widget = this;
    this.saveable = {
      autosaveable: false,
      get dirty() { return widget.image?.data !== widget.saved; },
      onDirtyChanged: this.dirty.event, onContentChanged: this.changed.event,
      createSnapshot: () => ({ value: serializeBitmap(this.image) }),
      applySnapshot: (snapshot: Saveable.Snapshot) => {
        const value = Saveable.Snapshot.read(snapshot);
        if (value) {
          this.image = parseBitmap(value);
          this.notifyEdit();
        }
      },
      save: () => this.save(this.uri), saveAs: options => this.save(options.target), filters: () => filters
    };
  }

  async initialize(uri: URI): Promise<void> {
    this.uri = uri;
    this.image = parseBitmap((await this.files.read(uri)).value);
    this.saved = this.image.data;
    this.id = BITMAP_EDITOR + ':' + uri.toString();
    this.title.label = uri.path.base;
    this.title.closable = true;
    this.title.iconClass = codicon('file-media');
    this.addClass('cc-bitmap-editor');
    this.update();
  }

  getResourceUri(): URI { return this.uri; }
  createMoveToUri(uri: URI): URI { return uri; }

  private async save(uri: URI): Promise<void> {
    const snapshot = this.image.data.slice();
    await this.files.write(uri, serializeBitmap({ ...this.image, data: snapshot }));
    this.uri = uri;
    this.title.label = uri.path.base;
    this.saved = snapshot.every((b, i) => b === this.image.data[i]) ? this.image.data : snapshot;
    this.dirty.fire();
    this.update();
  }

  private async exportPicture(): Promise<void> {
    const target = await this.dialogs.showSaveDialog({
      title: 'Export Koala Picture', inputValue: this.uri.path.name + '.koa', filters: koalaFilters
    }, await this.files.resolve(this.uri.parent));
    if (target && !target.isEqual(this.uri)) {
      await this.files.writeFile(target, BinaryBuffer.wrap(exportKoala(this.image)));
    }
  }

  private beginEdit(): void {
    this.history.push(this.image.data);
    if (this.history.length > 100) this.history.shift();
    this.future.length = 0;
    this.image.data = this.image.data.slice();
  }

  private step(from: Uint8Array[], to: Uint8Array[]): void {
    const data = from.pop();
    if (!data) return;
    to.push(this.image.data);
    this.image.data = data;
    this.notifyEdit();
  }

  private notifyEdit(): void {
    this.changed.fire();
    this.dirty.fire();
    this.update();
  }

  private point(event: React.PointerEvent<HTMLCanvasElement>): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(159, Math.floor((event.clientX - rect.left) * 160 / rect.width)));
    const y = Math.max(0, Math.min(199, Math.floor((event.clientY - rect.top) * 200 / rect.height)));
    this.cell = bitmapCell(x, y);
    if (this.select || event.button === 2 || event.shiftKey) {
      this.slot = bitmapSlot(this.image.data, x, y);
      this.update();
      return;
    }
    if (!this.previous) this.beginEdit();
    const [px, py] = this.previous ?? [x, y];
    const steps = Math.max(1, Math.abs(px - x), Math.abs(py - y));
    for (let i = 1; i <= steps; i++) {
      paintBitmap(this.image.data, Math.round(px + (x - px) * i / steps),
        Math.round(py + (y - py) * i / steps), this.slot);
    }
    this.previous = [x, y];
    this.notifyEdit();
  }

  private draw(): void {
    const ctx = this.canvas.current?.getContext('2d');
    if (!ctx) return;
    const pixels = ctx.createImageData(160, 200);
    const data = this.image.data;
    const rgb = palette.map(color => parseInt(color.hex.slice(1), 16));
    for (let i = 0; i < 32000; i++) {
      const x = i % 160, y = Math.floor(i / 160);
      const color = rgb[bitmapColor(data, bitmapCell(x, y), bitmapSlot(data, x, y))];
      pixels.data.set([color >> 16, (color >> 8) & 255, color & 255, 255], i * 4);
    }
    ctx.putImageData(pixels, 0, 0);
  }

  protected render(): React.ReactNode {
    if (!this.image) return null;
    const data = this.image.data;
    const button = 'theia-button';
    return <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: 10, gap: 8, boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <button className={button} onClick={() => void this.save(this.uri)}>Save</button>
        <button className={button} disabled={!this.history.length} onClick={() => this.step(this.history, this.future)}>Undo</button>
        <button className={button} disabled={!this.future.length} onClick={() => this.step(this.future, this.history)}>Redo</button>
        <button className={button} onClick={() => void this.exportPicture()}>Export .KOA</button>
        <select aria-label="Zoom" className="theia-select" value={this.zoom} onChange={e => { this.zoom = Number(e.target.value); this.update(); }}>
          {[1, 2, 3, 4, 6, 8].map(n => <option key={n} value={n}>{n}×</option>)}
        </select>
        <label><input type="checkbox" checked={this.select} onChange={e => { this.select = e.target.checked; this.update(); }}/> Pick cell</label>
        <span>Cell {this.cell % 40}, {Math.floor(this.cell / 40)}</span>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {['Background', 'Screen 1', 'Screen 2', 'Color RAM'].map((label, slot) => {
          const color = palette[bitmapColor(data, this.cell, slot)];
          return <button key={label} aria-pressed={slot === this.slot} style={{
            background: color.hex, color: color.text, padding: '5px 10px',
            border: '2px solid ' + (slot === this.slot ? 'var(--theia-focusBorder)' : 'transparent')
          }} onClick={() => { this.slot = slot; this.select = false; this.update(); }}>{label}</button>;
        })}
      </div>
      <div style={{ display: 'flex', gap: 3, alignItems: 'center', flexWrap: 'wrap' }}>
        {palette.map(c => <button key={c.index} title={c.name} aria-label={c.name} style={{
          background: c.hex, width: 21, height: 21, border: '1px solid var(--theia-contrastBorder)'
        }} onClick={() => {
          this.beginEdit();
          setBitmapColor(this.image.data, this.cell, this.slot, c.index);
          this.notifyEdit();
        }}/>)}
        <span>{this.slot === 0 ? 'Changes the global background' : 'Changes this cell’s selected color'}</span>
      </div>
      <div style={{ overflow: 'auto', minHeight: 0 }}>
        <canvas width={160} height={200} ref={this.canvas} style={{
          width: 320 * this.zoom, height: 200 * this.zoom, imageRendering: 'pixelated', touchAction: 'none', cursor: 'crosshair'
        }} onContextMenu={e => e.preventDefault()} onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId);
          this.point(e);
        }} onPointerMove={e => { if (e.buttons === 1 && e.currentTarget.hasPointerCapture(e.pointerId)) this.point(e); }}
        onLostPointerCapture={() => { this.previous = undefined; }}/>
      </div>
      <DrawBitmap draw={() => this.draw()} />
    </div>;
  }
}

function DrawBitmap({ draw }: { draw: () => void }): null {
  React.useLayoutEffect(draw);
  return null;
}
