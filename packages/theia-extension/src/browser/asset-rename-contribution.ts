import { assetPathEdits } from '@commodore-commander/language-support/runtime';
import { FrontendApplicationContribution, WidgetManager } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common/message-service';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileOperation } from '@theia/filesystem/lib/common/files';
import { MonacoTextModelService } from '@theia/monaco/lib/browser/monaco-text-model-service';
import { Range } from '@theia/monaco-editor-core';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { applyEdits } from 'jsonc-parser';
import { assetPathRewriter } from './asset-move';
import { COMMODORE_SCREEN_WIDGET_FACTORY_ID, CommodoreScreenWidget } from './commodore-screen-widget';
import { isKickAssemblerFileExtension } from './kick-assembler-file-associations';
import { KickAssemblerWorkspaceFiles } from './kick-assembler-workspace-files';

@injectable()
export class AssetRenameContribution implements FrontendApplicationContribution {
  @inject(FileService) protected readonly files!: FileService;
  @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
  @inject(MonacoTextModelService) protected readonly models!: MonacoTextModelService;
  @inject(WidgetManager) protected readonly widgets!: WidgetManager;
  @inject(MessageService) protected readonly messages!: MessageService;

  onStart(): void {
    this.files.onDidRunUserOperation(event => {
      if (event.operation !== FileOperation.MOVE || !event.source) return;
      const root = this.workspace.getWorkspaceRootUri(event.source);
      if (!root?.isEqualOrParent(event.target)) return;
      event.waitUntil(this.updateReferences(root, event.source, event.target).catch(error => {
        this.messages.warn(`Could not update asset references: ${error}`);
      }));
    });
  }

  private async updateReferences(root: URI, from: URI, to: URI): Promise<void> {
    const folder = (await this.files.resolve(to)).isDirectory;
    const ext = from.path.ext.toLowerCase();
    const font = ext === '.charset' || ext === '.cccharset';
    if (!folder && !font && !['.screen', '.sprite', '.bitmap', '.sidscore'].includes(ext)) return;

    const discovery = new KickAssemblerWorkspaceFiles(uri => this.files.resolve(uri), uri =>
      isKickAssemblerFileExtension(uri.path.ext) ||
      ((folder || font || uri.isEqual(to)) && uri.path.ext.toLowerCase() === '.screen'));
    const candidates = [...await discovery.getFiles(root)];
    const tasks = root.resolve('.theia/tasks.json');
    if (await this.files.exists(tasks)) candidates.push(tasks);

    const failed: string[] = [];
    for (const file of candidates) {
      const kind = file.isEqual(tasks) ? 'tasks' : file.path.ext.toLowerCase() === '.screen' ? 'screen' : 'assembly';
      const rewrite = assetPathRewriter(file, from, to, kind === 'tasks' ? root : undefined);
      try {
        await this.edit(file, kind, rewrite);
        if (kind === 'screen') {
          for (const widget of this.widgets.getWidgets(COMMODORE_SCREEN_WIDGET_FACTORY_ID)) {
            if (widget instanceof CommodoreScreenWidget && widget.getResourceUri()?.isEqual(file)) {
              await widget.updateFontReference(rewrite);
            }
          }
        }
      } catch (error) {
        console.warn('Could not update asset references', file.toString(), error);
        failed.push(file.path.base);
      }
    }
    if (failed.length) this.messages.warn(`Check asset references in ${failed.join(', ')}.`);
  }

  private async edit(file: URI, kind: Parameters<typeof assetPathEdits>[0], rewrite: ReturnType<typeof assetPathRewriter>): Promise<void> {
    const key = file.toString();
    const disk = this.models.get(key) ? undefined : await this.files.read(file, { acceptTextOnly: true });
    const editor = this.models.get(key);
    if (editor) {
      const model = editor.textEditorModel;
      const edits = assetPathEdits(kind, model.getValue(), rewrite);
      if (!edits.length) return;
      if (editor.readOnly) throw new Error('Read-only editor');
      const dirty = editor.dirty;
      model.pushStackElement();
      model.pushEditOperations(null, edits.map(({ offset, length, content }) => ({
        range: Range.fromPositions(model.getPositionAt(offset), model.getPositionAt(offset + length)),
        text: content
      })), () => null);
      model.pushStackElement();
      if (!dirty) await editor.save();
    } else if (disk) {
      const edits = assetPathEdits(kind, disk.value, rewrite);
      if (edits.length) {
        await this.files.write(file, applyEdits(disk.value, edits), {
          encoding: disk.encoding, etag: disk.etag, mtime: disk.mtime
        });
      }
    }
  }
}
