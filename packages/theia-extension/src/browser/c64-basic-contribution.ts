import { basicCompletions, basicLineTokens, compileC64Basic } from '@commodore-commander/language-support/runtime';
import { ApplicationShell, FrontendApplicationContribution, WidgetManager } from '@theia/core/lib/browser';
import { TabBarToolbarContribution, TabBarToolbarRegistry } from '@theia/core/lib/browser/shell/tab-bar-toolbar';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager, EditorWidget } from '@theia/editor/lib/browser';
import * as monaco from '@theia/monaco-editor-core';
import { COMMODORE_MACHINE_PROFILE_WIDGET_ID, CommodoreMachineProfileSelectionService } from './commodore-machine-profile-selection';
import { CommodoreMachineProfileWidget } from './commodore-machine-profile-widget';

const language = 'commodore-basic-v2';
const run = { id: 'commodoreCommander.basic.run', label: 'Run C64 BASIC in Machine' };

function basicEditor(widget: unknown): widget is EditorWidget {
  return widget instanceof EditorWidget && widget.editor.uri.path.ext.toLowerCase() === '.bas';
}

@injectable()
export class C64BasicContribution implements FrontendApplicationContribution, CommandContribution, TabBarToolbarContribution {
  @inject(EditorManager) protected readonly editors!: EditorManager;
  @inject(MessageService) protected readonly messages!: MessageService;
  @inject(WidgetManager) protected readonly widgets!: WidgetManager;
  @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
  @inject(CommodoreMachineProfileSelectionService) protected readonly machines!: CommodoreMachineProfileSelectionService;

  initialize(): void {
    monaco.languages.register({ id: language, aliases: ['Commodore BASIC V2'], extensions: ['.bas'] });
    monaco.languages.setLanguageConfiguration(language, {
      wordPattern: /[a-zA-Z]+[$#]?|[0-9]+/g,
      brackets: [['(', ')']],
      autoClosingPairs: [{ open: '(', close: ')', notIn: ['string', 'comment'] }, { open: '"', close: '"' }]
    });
    monaco.languages.registerCompletionItemProvider(language, {
      provideCompletionItems(model, position) {
        const line = model.getLineContent(position.lineNumber);
        const items = basicCompletions(line, position.column - 1);
        return {
          suggestions: items.map(({ word, start, end, kind, example }) => ({
            label: word,
            detail: example,
            kind: monaco.languages.CompletionItemKind[kind],
            insertText: word,
            range: new monaco.Range(position.lineNumber, start + 1, position.lineNumber, end + 1)
          }))
        };
      }
    });
    const initial: monaco.languages.IState = { clone: () => initial, equals: other => other === initial };
    monaco.languages.setTokensProvider(language, {
      getInitialState: () => initial,
      tokenize: (line, state) => ({ tokens: basicLineTokens(line), endState: state })
    });
  }

  registerToolbarItems(toolbar: TabBarToolbarRegistry): void {
    toolbar.registerItem({
      id: run.id + '.toolbar', command: run.id, text: '$(play)', tooltip: run.label,
      isVisible: basicEditor
    });
  }

  registerCommands(commands: CommandRegistry): void {
    commands.registerCommand(run, {
      isVisible: () => basicEditor(this.editors.currentEditor),
      execute: async widget => {
        const editor = basicEditor(widget) ? widget : this.editors.currentEditor;
        if (!basicEditor(editor)) return this.messages.error('Open a C64 BASIC V2 .bas file first.');
        const machine = this.machines.getActiveMachineConfiguration(editor.editor.uri);
        if (machine.profile !== 'c64') return this.messages.error('Select C64 in the Machine view to run BASIC V2.');
        const source = editor.editor.document.getText();
        try {
          // Validate before changing the current Machine display or power state.
          compileC64Basic(source);
          const view = await this.widgets.getOrCreateWidget<CommodoreMachineProfileWidget>(COMMODORE_MACHINE_PROFILE_WIDGET_ID);
          if (!view.isAttached) await this.shell.addWidget(view, { area: 'right', rank: 100 });
          await this.shell.revealWidget(view.id);
          await view.runBasic(source, machine);
        } catch (error) {
          void this.messages.error(error instanceof Error ? error.message : String(error));
        }
      }
    });
  }
}
