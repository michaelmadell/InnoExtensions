import {
  createConnection, type Definition, DidChangeConfigurationNotification, type DocumentHighlight, type Hover,
  ProposedFeatures, type ServerCapabilities, TextDocuments, TextDocumentSyncKind,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { loadAssets } from './assets.ts';
import { Completer } from './completion.ts';
import { Reference } from './data.ts';
import { describe, describeSymbol } from './describe.ts';
import { diagnose } from './diagnostics.ts';
import { TypeResolver } from './pascal-types.ts';
import { findReferences } from './references.ts';
import { Resolver } from './resolve.ts';
import { signatureHelp } from './signature.ts';
import { documentSymbols, foldingRanges } from './structure.ts';
import { createParser } from './syntax.ts';
import { type OpenScript, Workspace } from './workspace.ts';

const SETTINGS_SECTION = 'innosetup';
const DIAGNOSTICS_DELAY = 300;

const CAPABILITIES: ServerCapabilities = {
  textDocumentSync: TextDocumentSyncKind.Incremental,
  completionProvider: { resolveProvider: true, triggerCharacters: ['[', '#', '{', '.', ':', ';', '=', ',', ' '] },
  hoverProvider: true,
  signatureHelpProvider: { triggerCharacters: ['(', ','] },
  definitionProvider: true,
  referencesProvider: true,
  documentHighlightProvider: true,
  documentSymbolProvider: true,
  foldingRangeProvider: true,
};

/** Reads { diagnostics: { enable } } from settings of any shape. */
function diagnosticsEnabled(settings: unknown): boolean | undefined {
  const diagnostics = isRecord(settings) ? settings['diagnostics'] : undefined;
  const enable = isRecord(diagnostics) ? diagnostics['enable'] : undefined;
  return typeof enable === 'boolean' ? enable : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

async function main(): Promise<void> {
  const assets = loadAssets();
  const reference = new Reference(assets.data);
  const workspace = new Workspace(await createParser(assets.runtime, assets.grammar));
  const types = new TypeResolver(reference, workspace);
  const resolver = new Resolver(reference, workspace, types);
  const completer = new Completer(reference, workspace, types);

  const connection = createConnection(ProposedFeatures.all);
  const documents = new TextDocuments(TextDocument);
  const timers = new Map<string, NodeJS.Timeout>();
  let showDiagnostics = true;
  let hasSnippets = false;
  let canPullSettings = false;
  let canRegisterSettings = false;

  const scriptOf = ({ textDocument }: { textDocument: { uri: string } }): OpenScript | undefined => {
    const document = documents.get(textDocument.uri);
    return document && workspace.script(document);
  };

  const publish = (document: TextDocument): void => {
    const diagnostics = showDiagnostics ? diagnose(reference, workspace.script(document)) : [];
    void connection.sendDiagnostics({ uri: document.uri, version: document.version, diagnostics });
  };

  const schedule = (document: TextDocument, delay = DIAGNOSTICS_DELAY): void => {
    clearTimeout(timers.get(document.uri));
    timers.set(document.uri, setTimeout(() => {
      timers.delete(document.uri);
      publish(document);
    }, delay));
  };

  const updateSettings = (settings: unknown): void => {
    const enabled = diagnosticsEnabled(settings) ?? true;
    if (enabled === showDiagnostics) return;
    showDiagnostics = enabled;
    documents.all().forEach((document) => schedule(document, 0));
  };

  const pullSettings = async (): Promise<void> => {
    const settings: unknown = await connection.workspace.getConfiguration(SETTINGS_SECTION);
    // Clients that do not know the section answer null, and the initialization options stay in use.
    if (diagnosticsEnabled(settings) !== undefined) updateSettings(settings);
  };

  connection.onInitialize(({ capabilities, initializationOptions }) => {
    hasSnippets = capabilities.textDocument?.completion?.completionItem?.snippetSupport === true;
    canPullSettings = capabilities.workspace?.configuration === true;
    canRegisterSettings = capabilities.workspace?.didChangeConfiguration?.dynamicRegistration === true;
    updateSettings(initializationOptions);
    return { capabilities: CAPABILITIES, serverInfo: { name: 'innosetup-language-server', version: process.env['SERVER_VERSION'] ?? 'dev' } };
  });

  connection.onInitialized(async () => {
    if (canRegisterSettings) {
      await connection.client.register(DidChangeConfigurationNotification.type, { section: SETTINGS_SECTION });
    }
    if (canPullSettings) await pullSettings();
  });

  connection.onDidChangeConfiguration(async ({ settings }: { settings: unknown }) => {
    const pushed = isRecord(settings) && SETTINGS_SECTION in settings ? settings[SETTINGS_SECTION] : settings;
    if (diagnosticsEnabled(pushed) !== undefined) updateSettings(pushed);
    else if (canPullSettings) await pullSettings();
  });

  documents.onDidChangeContent(({ document }) => schedule(document));
  documents.onDidClose(({ document }) => {
    clearTimeout(timers.get(document.uri));
    timers.delete(document.uri);
    workspace.close(document.uri);
    void connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
  });

  connection.onCompletion((params) => {
    const script = scriptOf(params);
    const triggerCharacter = params.context?.triggerCharacter;
    return script
      ? completer.complete(script, params.position, { snippets: hasSnippets, ...(triggerCharacter && { triggerCharacter }) })
      : [];
  });
  connection.onCompletionResolve((item) => completer.resolve(item));

  connection.onHover((params): Hover | null => {
    const script = scriptOf(params);
    const found = script && resolver.at(script, params.position);
    if (!found) return null;
    const parts = [
      ...found.symbols.slice(0, 3).map((symbol) => describeSymbol(symbol)),
      ...(found.target ? [describe(reference, found.target) ?? ''] : []),
    ].filter(Boolean);
    return parts.length > 0 ? { contents: { kind: 'markdown', value: parts.join('\n\n---\n\n') }, range: found.range } : null;
  });

  connection.onSignatureHelp((params) => {
    const script = scriptOf(params);
    return script ? signatureHelp(reference, workspace, types, script, params.position) : null;
  });

  connection.onDefinition((params): Definition => {
    const script = scriptOf(params);
    const found = script && resolver.at(script, params.position);
    if (!found) return [];
    if (found.include) {
      const uri = workspace.includeTarget(script, found.include);
      const start = { line: 0, character: 0 };
      return uri ? [{ uri, range: { start, end: start } }] : [];
    }
    return found.symbols.map((symbol) => ({ uri: symbol.uri, range: symbol.nameRange }));
  });

  connection.onReferences((params) => {
    const script = scriptOf(params);
    if (!script) return [];
    const locations = findReferences(resolver, script, params.position);
    if (params.context.includeDeclaration) return locations;
    const declarations = (resolver.at(script, params.position)?.symbols ?? []).map((s) => JSON.stringify(s.nameRange));
    return locations.filter(({ range }) => !declarations.includes(JSON.stringify(range)));
  });

  connection.onDocumentHighlight((params): DocumentHighlight[] => {
    const script = scriptOf(params);
    return script ? findReferences(resolver, script, params.position).map(({ range }) => ({ range })) : [];
  });

  connection.onDocumentSymbol((params) => {
    const script = scriptOf(params);
    return script ? documentSymbols(script.tree.rootNode) : [];
  });

  connection.onFoldingRanges((params) => {
    const script = scriptOf(params);
    return script ? foldingRanges(script.tree.rootNode) : [];
  });

  documents.listen(connection);
  connection.listen();
}

main().catch((error: unknown) => {
  // Standard output belongs to the protocol.
  console.error(error);
  process.exit(1);
});
