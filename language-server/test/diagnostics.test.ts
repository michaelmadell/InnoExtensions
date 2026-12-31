import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diagnose } from '../src/diagnostics.ts';
import { open, reference } from './helpers.ts';

const messages = (text: string): string[] => diagnose(reference, open(text).script).map((d) => String(d.message));

describe('mistakes', () => {
  it.each([
    ['[Fils]', 'Did you mean "Files"?'],
    ['[Setup]\nAppNam=x', 'Did you mean "AppName"?'],
    ['[Setup]\nSetupLogging=maybe', 'must be yes or no'],
    ['[Files]\nSource: "a"; DestDri: "b"', 'Did you mean "DestDir"?'],
    ['[Files]\nSource: "a"; Flags: ignorversion', 'Did you mean "ignoreversion"?'],
    ['[Files]\nSource: "a"; Source: "b"', 'already set'],
    ['[Icons]\nName: "a"', 'needs Filename'],
    ['[Files]\nSource: "a"; DestDir: "{ap}"', 'Unknown constant "ap"'],
    ['[Setup]\nAppName=x\n[Tasks]\nName: icon; Description: "x"\n[Files]\nSource: "a"; Tasks: icons', 'Did you mean "icon"?'],
    ['[Setup]\nWindowVisible=yes', 'obsolete'],
    ['[Setup]\nDefaultDirName={pf}\\x', 'now called {commonpf}'],
  ])('%s', (text, expected) => {
    const found = messages(text);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(expected);
  });
});

describe('says nothing about', () => {
  it.each([
    ['sections of other tools', '[_ISTool]\nEnableISX=true'],
    ['text from the preprocessor', '[Icons]\nName: "a"; {#Rest}\n[Files]\nSource: "a"; Flags: {#Flags}'],
    ['names in a file that is included elsewhere', '[Files]\nSource: "a"; Tasks: icon'],
    ['names when other files are included', '#include "x.iss"\n[Setup]\nAppName=x\n[Files]\nSource: "a"; Tasks: icon'],
    ['the languages and types that Inno Setup supplies', '[Setup]\nAppName=x\n[Components]\nName: a; Description: "b"; Types: full'],
    ['braces that are escaped', '[Setup]\nAppId={{0000}'],
    ['old data in the registry', '[Registry]\nRoot: HKA; Subkey: "a"; ValueType: string; ValueName: "b"; ValueData: "{olddata};x"'],
    ['other spellings of yes and no', '[Setup]\nSetupLogging=1\nSolidCompression=TRUE'],
  ])('%s', (_, text) => {
    expect(messages(text)).toEqual([]);
  });

  it('the example script', () => {
    expect(messages(readFileSync(join(import.meta.dirname, '../../examples/sample.iss'), 'utf8'))).toEqual([]);
  });
});
