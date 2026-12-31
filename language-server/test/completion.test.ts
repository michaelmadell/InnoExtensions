import { CompletionItemKind } from 'vscode-languageserver';
import { describe, expect, it } from 'vitest';
import { completer, open } from './helpers.ts';

function complete(marked: string, options: { snippets?: boolean; triggerCharacter?: string } = {}) {
  const { script, position } = open(marked);
  return completer.complete(script, position, { snippets: true, ...options });
}
const labels = (marked: string, trigger?: string): string[] =>
  complete(marked, trigger ? { triggerCharacter: trigger } : {}).map((item) => item.label);
function inserted(marked: string, label: string, snippets = true): string | undefined {
  const item = complete(marked, { snippets }).find((i) => i.label === label);
  return item?.textEdit?.newText;
}

describe('sections and settings', () => {
  it('completes section names and closes the bracket once', () => {
    expect(inserted('[Fi|', 'Files')).toBe('Files]');
    expect(inserted('[Fi|]', 'Files')).toBe('Files');
  });

  it('completes directives without the obsolete ones', () => {
    expect(inserted('[Setup]\nCompr|', 'Compression')).toBe('Compression=');
    expect(labels('[Setup]\nWind|')).not.toContain('WindowVisible');
  });

  it('completes the values of a directive', () => {
    expect(labels('[Setup]\nSetupLogging=|')).toEqual(['yes', 'no']);
    expect(labels('[Setup]\nArchitecturesAllowed=x64compatible and |')).toContain('arm64');
  });
});

describe('entries', () => {
  it('offers parameters that are not used yet', () => {
    const found = labels('[Files]\nSource: "a;b"; Flags: ignoreversion; |');
    expect(found).toContain('DestDir');
    expect(found).not.toContain('Source');
    expect(found).not.toContain('Flags');
  });

  it('offers flags that are not used yet, also on a continued line', () => {
    const found = labels('[Files]\nSource: "a"; \\\n  Flags: ignoreversion |');
    expect(found).toContain('recursesubdirs');
    expect(found).not.toContain('ignoreversion');
  });

  it('puts quotes around text values', () => {
    expect(inserted('[Files]\n|', 'Source')).toBe('Source: "$1"$0');
    expect(inserted('[Files]\n|', 'Source', false)).toBe('Source: "');
    expect(inserted('[Files]\n|', 'Flags')).toBe('Flags: ');
  });

  it('offers names from other sections and functions from [Code]', () => {
    expect(labels('[Tasks]\nName: "icon"; Description: "x"\n[Files]\nSource: "a"; Tasks: |')).toEqual(['icon']);
    expect(labels('[Files]\nSource: "a"; Check: |\n[Code]\nfunction Mine: Boolean;\nbegin\nend;')).toContain('Mine');
  });

  it('completes constants inside text', () => {
    expect(inserted('[Files]\nSource: "a"; DestDir: "{|"', 'app')).toBe('app}');
    expect(inserted('[Files]\nSource: "a"; DestDir: "{|}"', 'app')).toBe('app');
    expect(labels('[Setup]\nAppId={{|')).not.toContain('app');
    expect(inserted('[CustomMessages]\nHello=Hi\n[Run]\nFilename: "{cm:|"', 'Hello')).toBe('Hello}');
  });

  it('completes nothing in a comment', () => {
    expect(labels('[Files]\n; Source: |')).toEqual([]);
  });
});

describe('Pascal Script', () => {
  it('completes local and global names, functions and types', () => {
    const found = labels('[Code]\nvar G: Integer;\nprocedure P(A: String);\nvar L: String;\nbegin\n  |\nend;');
    expect(found).toEqual(expect.arrayContaining(['G', 'P', 'A', 'L', 'MsgBox', 'TStringList', 'if']));
  });

  it('keeps local names out of other routines', () => {
    expect(labels('[Code]\nprocedure P(A: String);\nbegin\nend;\nprocedure Q;\nbegin\n  |\nend;')).not.toContain('A');
  });

  it('completes members, including inherited ones', () => {
    const found = labels('[Code]\nvar L: TStringList;\nbegin\n  L.|\nend.');
    expect(found).toEqual(expect.arrayContaining(['Sorted', 'Add', 'Free']));
    expect(labels('[Code]\nbegin\n  WizardForm.NextButton.|\nend.')).toContain('Caption');
    expect(labels('[Code]\ntype T = record Field: Integer; end;\nvar R: T;\nbegin\n  R.|\nend.')).toEqual(['Field']);
  });

  it('writes out event functions', () => {
    expect(inserted('[Code]\n|', 'InitializeSetup')).toBe('function InitializeSetup: Boolean;\nbegin\n  $0\nend;');
    expect(inserted('[Code]\nprocedure Cur|', 'CurStepChanged')).toBe('CurStepChanged(CurStep: TSetupStep);\nbegin\n  $0\nend;');
    expect(labels('[Code]\nprocedure Cur|')).not.toContain('InitializeSetup');
  });

  it('completes nothing in comments, and does not open by itself after a space', () => {
    expect(labels('[Code]\n// a |')).toEqual([]);
    expect(labels('[Code]\n{ a |\n b }')).toEqual([]);
    expect(labels('[Code]\nbegin\n  X := |\nend.', ' ')).toEqual([]);
  });
});

describe('preprocessor', () => {
  it('completes directives, defines and functions', () => {
    expect(labels('#|')).toEqual(expect.arrayContaining(['define', 'include', 'ifdef']));
    expect(labels('#define MyApp "x"\n[Setup]\nAppName={#|}')).toEqual(expect.arrayContaining(['MyApp', 'GetStringFileInfo', 'SourcePath']));
    expect(labels('#define MyApp "x"\n#if |')).toContain('MyApp');
  });
});

it('sends no snippets to editors without support for them', () => {
  for (const marked of ['|', '[Files]\n|', '[Code]\nbegin\n  |\nend.', '#|', '[Code]\n|', '[Files]\nSource: "{|']) {
    for (const item of complete(marked, { snippets: false })) {
      expect(item.kind).not.toBe(CompletionItemKind.Snippet);
      expect(item.textEdit?.newText).not.toContain('$');
    }
  }
});

it('adds documentation when an item is resolved', () => {
  const item = complete('[Files]\nSource: "a"; Flags: |').find((i) => i.label === 'ignoreversion')!;
  expect(item.documentation).toBeUndefined();
  expect(completer.resolve(item).documentation).toMatchObject({ value: expect.stringContaining('regardless of their version') });
});
