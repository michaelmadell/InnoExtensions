import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  type CompletionList, createProtocolConnection, type Diagnostic, type Hover, type InitializeResult, type ProtocolConnection,
  StreamMessageReader, StreamMessageWriter,
} from 'vscode-languageserver/node';

/** Talks to the real process. Set SERVER to test dist/server.js instead of the source. */
const server = process.env['SERVER'] ?? join(import.meta.dirname, '../src/server.ts');
const uri = 'file:///c%3A/scripts/test.iss';
const text = '[Setup]\nAppNam=x\n[Files]\nSource: "a"; Flags: ignoreversion\n';

const child = spawn(process.execPath, [server, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
let connection: ProtocolConnection;
let settings = { diagnostics: { enable: true } };
const published: Diagnostic[][] = [];
let onPublished: (() => void) | undefined;

const nextDiagnostics = (): Promise<Diagnostic[]> =>
  new Promise((resolve) => { onPublished = () => resolve(published.at(-1)!); });

beforeAll(() => {
  connection = createProtocolConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
  connection.onRequest('workspace/configuration', () => [settings]);
  connection.onRequest('client/registerCapability', () => null);
  connection.onNotification('textDocument/publishDiagnostics', (params: { diagnostics: Diagnostic[] }) => {
    published.push(params.diagnostics);
    onPublished?.();
  });
  connection.listen();
});

afterAll(() => {
  connection.dispose();
  child.kill();
});

it('works through the protocol', async () => {
  const { capabilities } = await connection.sendRequest<InitializeResult>('initialize', {
    processId: process.pid, rootUri: null,
    capabilities: {
      workspace: { configuration: true, didChangeConfiguration: { dynamicRegistration: true } },
      textDocument: { completion: { completionItem: { snippetSupport: true } } },
    },
  });
  expect(capabilities).toMatchObject({ hoverProvider: true, definitionProvider: true, foldingRangeProvider: true });
  await connection.sendNotification('initialized', {});

  const first = nextDiagnostics();
  await connection.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'innosetup', version: 1, text } });
  expect((await first).map((d) => d.message)).toEqual([expect.stringContaining('AppName')]);

  const hover = await connection.sendRequest<Hover>('textDocument/hover', { textDocument: { uri }, position: { line: 3, character: 2 } });
  expect(hover.contents).toMatchObject({ kind: 'markdown', value: expect.stringContaining('source file') });

  // Typed text: a changed document is parsed again.
  const second = nextDiagnostics();
  await connection.sendNotification('textDocument/didChange', {
    textDocument: { uri, version: 2 },
    contentChanges: [{ range: { start: { line: 1, character: 6 }, end: { line: 1, character: 6 } }, text: 'e' }],
  });
  expect(await second).toEqual([]);

  const items = await connection.sendRequest<CompletionList['items']>('textDocument/completion', {
    textDocument: { uri }, position: { line: 3, character: 33 }, context: { triggerKind: 1 },
  });
  expect(items.map((i) => i.label)).toContain('recursesubdirs');
});

it('follows the diagnostics setting', async () => {
  const wrong = nextDiagnostics();
  await connection.sendNotification('textDocument/didChange', { textDocument: { uri, version: 3 }, contentChanges: [{ text }] });
  expect(await wrong).toHaveLength(1);

  settings = { diagnostics: { enable: false } };
  const off = nextDiagnostics();
  await connection.sendNotification('workspace/didChangeConfiguration', { settings: null });
  expect(await off).toEqual([]);
});

it('stops when it is asked to', async () => {
  await connection.sendRequest('shutdown');
  const exited = new Promise((resolve) => child.once('exit', resolve));
  await connection.sendNotification('exit');
  expect(await exited).toBe(0);
});
