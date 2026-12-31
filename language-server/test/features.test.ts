import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describe as documentation, describeSymbol } from '../src/describe.ts';
import { findReferences } from '../src/references.ts';
import { signatureHelp } from '../src/signature.ts';
import { documentSymbols, foldingRanges } from '../src/structure.ts';
import { open, reference, resolver, types, workspace } from './helpers.ts';

function hover(marked: string): string {
  const { script, position } = open(marked);
  const found = resolver.at(script, position);
  return [...(found?.symbols.map(describeSymbol) ?? []), found?.target ? documentation(reference, found.target) : ''].join('\n');
}

describe('hover', () => {
  it.each([
    ['[Se|tup]', '**\\[Setup\\]** section'],
    ['[Setup]\nApp|Id=x', 'uninstall log files'],
    ['[Setup]\nArchitecturesAllowed=x64comp|atible', 'capable of running x64 binaries'],
    ['[Files]\nSource: "a"; Dest|Dir: "b"', '**DestDir** parameter'],
    ['[Files]\nSource: "a"; Flags: external ignore|version', '**ignoreversion**'],
    ['[UninstallRun]\nFilename: "a"; Flags: run|hidden', '**runhidden**'],
    ['[Files]\nSource: "a"; DestDir: "{ap|p}\\x"', 'The application directory'],
    ['[Run]\nFilename: "{cm:Launch|Program,My App}"', 'Launch %1'],
    ['[Messages]\nWelcome|Label1=Hi', 'Default text'],
    ['#def|ine X 1', '**#define**'],
    ['#define X Get|Env("A")', 'str GetEnv(str Name)'],
    ['[Code]\nbegin\n  Msg|Box(\'x\', mbError, MB_OK);\nend.', 'function MsgBox('],
    ['[Code]\nvar L: TStringList;\nbegin\n  L.Ad|d(\'x\');\nend.', 'Member of `TStrings`'],
    ['[Code]\nprocedure Initialize|Wizard;\nbegin\nend;', 'event function'],
    ['[Code]\n// Says hello\nprocedure Hel|lo;\nbegin\nend;', 'Says hello'],
    ['#define MyApp "x"\n[Setup]\nAppName={#My|App}', '#define MyApp "x"'],
  ])('%s', (marked, expected) => {
    expect(hover(marked)).toContain(expected);
  });
});

describe('definitions and references', () => {
  it('prefers local names to global ones', () => {
    const { script, position } = open('[Code]\nvar A: Integer;\nprocedure P(A: String);\nbegin\n  Log(|A);\nend;');
    expect(resolver.at(script, position)?.symbols.map((s) => s.type)).toEqual(['parameter']);
    expect(findReferences(resolver, script, position).map((r) => r.range.start.line)).toEqual([2, 4]);
  });

  it('finds tasks in expressions and in quotes', () => {
    const { script, position } = open([
      '[Tasks]', 'Name: "ic|on"; Description: "icon"', '[Files]', 'Source: "a"; Tasks: not icon', 'Source: "b"; Tasks: "other icon"',
    ].join('\n'));
    expect(findReferences(resolver, script, position).map((r) => r.range.start.line)).toEqual([1, 3, 4]);
  });

  it('follows #include', () => {
    const directory = mkdtempSync(join(tmpdir(), 'innosetup-'));
    try {
      writeFileSync(join(directory, 'common.iss'), '#define Shared 1\n[Code]\nprocedure Helper;\nbegin\nend;\n');
      const uri = pathToFileURL(join(directory, 'main.iss')).href;
      const main = '#include "common.iss"\n[Code]\nbegin\n  Hel|per;\nend.';
      const { script, position } = open(main, uri);
      const common = pathToFileURL(join(directory, 'common.iss')).href;
      expect(resolver.at(script, position)?.symbols).toMatchObject([{ uri: common, nameRange: { start: { line: 2, character: 10 } } }]);
      expect(workspace.includeTarget(script, 'common.iss')).toBe(common);
      expect(workspace.includeTarget(script, 'missing.iss')).toBeUndefined();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});

describe('signature help', () => {
  function help(marked: string): [string, number | null | undefined] | null {
    const { script, position } = open(marked);
    const found = signatureHelp(reference, workspace, types, script, position);
    return found && [found.signatures[0]!.label, found.activeParameter];
  }

  it.each([
    ["[Code]\nbegin\n  MsgBox('a, b', |", 'function MsgBox(', 1],
    ["[Code]\nbegin\n  Log(Format('%d', [1, 2|", 'function Format(', 1],
    ['[Code]\nvar L: TStringList;\nbegin\n  L.Insert(0, |', 'procedure Insert(', 1],
    ['[Code]\nfunction F(A, B: String; C: Integer): String;\nbegin\nend;\nbegin\n  F(1, 2, |', 'function F(', 2],
    ['[Setup]\nAppName={#Copy("a", |', 'str Copy(', 1],
    ['#define M(str A, int B) A\n#define Q M(1, |', 'M(str A, int B)', 1],
    ['[Files]\nSource: "a"; Check: RegKeyExists(HKLM, |', 'function RegKeyExists(', 1],
  ])('%s', (marked, label, parameter) => {
    const found = help(marked);
    expect(found?.[0]).toContain(label);
    expect(found?.[1]).toBe(parameter);
  });

  it('is silent outside a call', () => {
    expect(help("[Code]\nbegin\n  Log('x');|")).toBeNull();
  });
});

const script = `#define A 1
[Setup]
AppName=x

[Files]
Source: "a"; \\
  DestDir: "b"

[Code]
#ifdef A
// one
// two
procedure P;
begin
  Log('x');
end;
#endif
`;

it('lists symbols by section', () => {
  const symbols = documentSymbols(open(script).script.tree.rootNode);
  expect(symbols.map((s) => [s.name, s.children?.map((c) => c.name)])).toEqual([
    ['#define A', undefined], ['[Setup]', ['AppName']], ['[Files]', ['a']], ['[Code]', ['P']],
  ]);
});

it('folds sections, entries, directives, comments and routines', () => {
  const ranges = foldingRanges(open(script).script.tree.rootNode).map((r) => [r.startLine, r.endLine]);
  expect(ranges).toEqual(expect.arrayContaining([[1, 2], [4, 6], [5, 6], [9, 16], [10, 11], [12, 15]]));
});
