import { analyzeSidScorePatterns } from '@commodore-commander/language-support/runtime';
import { DisposableCollection } from '@theia/core/lib/common/disposable';
import * as monaco from '@theia/monaco-editor-core';

type Index = ReturnType<typeof analyzeSidScorePatterns>;
type Model = monaco.editor.ITextModel;

function range(model: Model, span: {start: number; end: number}): monaco.Range {
  return monaco.Range.fromPositions(model.getPositionAt(span.start), model.getPositionAt(span.end));
}

export function registerPatternSupport(language: string): DisposableCollection {
  const cache = new WeakMap<Model, {version: number; index: Index}>();
  function index(model: Model): Index {
    const version = model.getVersionId();
    const entry = cache.get(model);
    if (entry?.version === version) return entry.index;
    const result = analyzeSidScorePatterns(model.getValue());
    cache.set(model, { version, index: result });
    return result;
  }
  const subscriptions = new DisposableCollection();
  const attached = new Map<Model, DisposableCollection>();
  function attach(model: Model): void {
    if (model.getLanguageId() !== language || attached.has(model)) return;
    const owner = language + '.patterns';
    const validate = () => {
      monaco.editor.setModelMarkers(model, owner, index(model).problems.map(problem => ({
        ...range(model, problem),
        message: problem.message, severity: monaco.MarkerSeverity.Error, source: 'SIDScore'
      })));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listeners = new DisposableCollection(
      model.onDidChangeContent(() => {
        clearTimeout(timer);
        timer = setTimeout(validate, 180);
      }),
      model.onWillDispose(() => listeners.dispose()),
      { dispose: () => {
        clearTimeout(timer);
        attached.delete(model);
        if (!model.isDisposed()) monaco.editor.setModelMarkers(model, owner, []);
      } }
    );
    attached.set(model, listeners);
    validate();
  }
  monaco.editor.getModels().forEach(attach);
  subscriptions.push({ dispose: () => attached.forEach(listeners => listeners.dispose()) });
  subscriptions.push(monaco.editor.onDidCreateModel(attach));
  subscriptions.push(monaco.editor.onDidChangeModelLanguage(({model}) => {
    attached.get(model)?.dispose();
    attach(model);
  }));
  subscriptions.push(monaco.languages.registerCompletionItemProvider(language, {
    triggerCharacters: ['@'],
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      return { suggestions: index(model).completions(model.getOffsetAt(position)).map(pattern => ({
        label: pattern.name, insertText: pattern.name, detail: 'SIDScore pattern',
        kind: monaco.languages.CompletionItemKind.Function,
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
      })) };
    }
  }));
  subscriptions.push(monaco.languages.registerDefinitionProvider(language, {
    provideDefinition(model, position) {
      const found = index(model).lookup(model.getOffsetAt(position));
      return found && { uri: model.uri, range: range(model, found.definition) };
    }
  }));
  subscriptions.push(monaco.languages.registerReferenceProvider(language, {
    provideReferences(model, position, context) {
      const found = index(model).lookup(model.getOffsetAt(position));
      if (!found) return [];
      const spans = context.includeDeclaration ? [found.definition, ...found.references] : found.references;
      return spans.map(span => ({ uri: model.uri, range: range(model, span) }));
    }
  }));
  subscriptions.push(monaco.languages.registerHoverProvider(language, {
    provideHover(model, position) {
      const pattern = index(model).lookup(model.getOffsetAt(position))?.definition;
      if (!pattern) return undefined;
      const duration = pattern.ticks ? ' · ' + pattern.ticks + ' written ticks' : '';
      return { contents: [
        { value: '**PATTERN ' + pattern.name + '**' + duration },
        { value: '```sidscore\n' + pattern.body + '\n```' }
      ] };
    }
  }));
  return subscriptions;
}
