/**
 * Generates data/innosetup.json from the Inno Setup source code.
 *
 *   node scripts/generate-data.ts <path to a clone of jrsoftware/issrc>
 *
 * Documentation comes from the help sources in ISHelp. Lists of names that the
 * compiler accepts come from the compiler itself, because the help leaves some out.
 */
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Constant, Directive, Documented, InnoSetupData, Member, NamedValue, Parameter, PascalType, Routine, Section,
} from '../src/data-types.ts';

const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/generate-data.ts <path to a clone of jrsoftware/issrc>');
  process.exit(1);
}

const read = (path: string): string =>
  readFileSync(join(source, path), 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');

function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Not found in the Inno Setup source: ${what}`);
  return value;
}

// ------------------------------------------------------------------ XML

function parseXml(path: string): Element {
  let text = read(path);
  // The DTDs are not loaded, so entities are replaced here.
  const entities = new Map([
    ['nbsp', '&#160;'], ['copy', '&#169;'], ['ge', '&#8805;'], ['mdash', '&#8212;'], ['ndash', '&#8211;'], ['rarr', '&#8594;'],
  ]);
  for (const [, name, , value] of text.matchAll(/<!ENTITY\s+(\w+)\s+(['"])(.*?)\2>/g)) {
    entities.set(name!, value!);
  }
  text = text.replace(/<!DOCTYPE[^[>]*(\[[\s\S]*?\]\s*)?>/, '');
  for (let pass = 0; pass < 3; pass++) {
    text = text.replace(/&(\w+);/g, (match, name: string) => entities.get(name) ?? match);
  }
  return required(new DOMParser().parseFromString(text, 'text/xml').documentElement, path);
}

const isElement = (node: Node): node is Element => node.nodeType === 1;
const childElements = (parent: Element, name?: string): Element[] =>
  [...parent.childNodes].filter((n): n is Element => isElement(n) && (!name || n.tagName === name));
const child = (parent: Element, name: string): Element | undefined => childElements(parent, name)[0];
const descendants = (parent: Element, name: string): Element[] => [...parent.getElementsByTagName(name)];
const textOf = (node: Node): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------- Markdown

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>#|]/g, (c) => `\\${c}`);
}

function code(text: string): string {
  const clean = text.replace(/\s+/g, ' ');
  return clean.trim() ? `\`${clean.trim()}\`` : '';
}

function codeBlock(element: Element): string {
  const lines = childElements(element, 'line');
  const text = lines.length > 0
    ? lines.map((line) => (line.textContent ?? '')).join('\n')
    : (element.textContent ?? '');
  return `\n\n\`\`\`iss\n${text.replaceAll('\u00A0', ' ').replace(/^\n+|\s+$/g, '')}\n\`\`\`\n\n`;
}

function list(element: Element, marker: (index: number) => string): string {
  const items = [...element.childNodes].filter(isElement).map((item, index) => {
    const prefix = item.tagName === 'li' ? `${marker(index)} ` : '';
    return prefix + markdown(item).replace(/\n/g, `\n${' '.repeat(prefix.length)}`);
  });
  return `\n\n${items.join('\n')}\n\n`;
}

function table(element: Element): string {
  const rows = descendants(element, 'tr').map((row) =>
    [...row.childNodes].filter(isElement).map((cell) => markdown(cell).replace(/\s*\n\s*/g, ' ')));
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]): string =>
    `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const hasHeader = descendants(element, 'th').length > 0;
  const [header, body] = hasHeader ? [rows[0]!, rows.slice(1)] : [[], rows];
  return `\n\n${[line(header), line(Array(width).fill('---')), ...body.map(line)].join('\n')}\n\n`;
}

function inline(node: Node): string {
  if (node.nodeType === 3) return escapeMarkdown((node.nodeValue ?? '').replace(/[\s\u00A0]+/g, ' '));
  if (!isElement(node)) return '';
  const content = (): string => [...node.childNodes].map(inline).join('');
  switch (node.tagName) {
    case 'p':
    case 'dd':
      return `\n\n${content()}\n\n`;
    case 'indent':
    case 'dl':
    case 'examples':
      return `\n\n${content()}\n\n`;
    case 'dt':
    case 'heading':
      return `\n\n**${textOf(node).replaceAll('*', '\\*')}**\n\n`;
    case 'example':
      return `\n\n${content()}\n\n`;
    case 'br':
      return '  \n';
    case 'tt':
    case 'sd':
    case 'sn':
    case 'isxfunc':
    case 'ispp':
    case 'evt':
      return code(node.textContent ?? '');
    case 'b':
      return content().trim() ? `**${content().trim()}**` : '';
    case 'i':
    case 'u':
      return content().trim() ? `*${content().trim()}*` : '';
    case 'pre':
    case 'precode':
      return codeBlock(node);
    case 'ul':
      return list(node, () => '-');
    case 'ol':
      return list(node, (i) => `${i + 1}.`);
    case 'table':
      return table(node);
    case 'extlink':
      return `[${content()}](${node.getAttribute('href') ?? ''})`;
    case 'link':
      return content() || code(node.getAttribute('href') ?? '');
    case 'img':
      return '';
    default:
      return content();
  }
}

function markdown(element: Element): string {
  // Code blocks keep their blank lines and trailing blanks.
  return [...element.childNodes]
    .map(inline)
    .join('')
    .split(/(```iss\n[\s\S]*?\n```)/)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<=\n) +(?=\S)(?!  )/g, (m) => m).replace(/\n[ \t]*\n[\s\n]*/g, '\n\n')))
    .join('')
    .trim();
}

// ------------------------------------------------------ Compiler sources

const compiler = read('Projects/Src/Compiler.SetupCompiler.pas');
const paramNames = new Map(
  [...compiler.matchAll(/^\s+(Param\w+) = '(\w+)';/gm)].map((m) => [m[1]!, m[2]!]),
);

const strings = (text: string): string[] => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
const enumNames = (path: string, prefix: string): { name: string; comment: string }[] =>
  [...read(path).matchAll(new RegExp(`^[ \\t]+${prefix}(\\w+)[,)]*;?[ \\t]*(\\{.*\\})?`, 'gm'))]
    .map((m) => ({ name: m[1]!, comment: m[2] ?? '' }));

interface CompilerSection { parameters: { name: string; required: boolean }[]; flags: string[] }

function compilerSection(proc: string): CompilerSection {
  const start = compiler.indexOf(`procedure TSetupCompiler.${proc}(`);
  if (start < 0) throw new Error(`Not found: ${proc}`);
  const infoStart = proc === 'EnumLanguagesProc'
    ? compiler.indexOf('LanguagesParamInfo: array')
    : compiler.indexOf('ParamInfo: array', start);
  const info = compiler.slice(infoStart, compiler.indexOf('));', infoStart));
  const parameters = [...info.matchAll(/\(Name: (\w+); Flags: \[([^\]]*)\]/g)].map((m) => ({
    name: required(paramNames.get(m[1]!), m[1]!),
    required: m[2]!.includes('piRequired'),
  }));
  const body = compiler.slice(start, compiler.indexOf('ExtractParameters(', start));
  const flags = strings(/\n  Flags: array\[[^\]]*\] of PChar = \(([^;]*)\);/.exec(body)?.[1] ?? '');
  return { parameters, flags };
}

// ------------------------------------------------------------- Sections

const setupHelp = parseXml('ISHelp/isetup.xml');
const codeHelp = parseXml('ISHelp/isx.xml');
const topics = new Map(
  [...descendants(setupHelp, 'topic'), ...descendants(codeHelp, 'topic')]
    .map((t) => [t.getAttribute('name')!, t]),
);
const topic = (name: string): Element => required(topics.get(name), `topic ${name}`);

function firstParagraphs(name: string, count = 2): string {
  const body = required(child(topic(name), 'body'), `${name} body`);
  const parts: string[] = [];
  for (const element of childElements(body)) {
    if (element.tagName === 'paramlist') break;
    if (element.tagName === 'p' && parts.length < count) parts.push(inline(element).trim());
    if (element.tagName === 'precode') {
      parts.push(codeBlock(element).trim());
      break;
    }
  }
  return parts.filter((p) => !/^Here is an example|^The following is a list/.test(p)).join('\n\n');
}

interface HelpParameter { doc: string; flags: Map<string, string> }

function helpParameters(topicName: string): Map<string, HelpParameter> {
  const result = new Map<string, HelpParameter>();
  for (const param of descendants(topic(topicName), 'param')) {
    const flags = new Map(
      descendants(param, 'flag').map((f) => [f.getAttribute('name')!.toLowerCase(), markdown(f)]),
    );
    // Flags have their own documentation, so their list is left out here.
    for (const flagList of descendants(param, 'flaglist')) flagList.parentNode?.removeChild(flagList);
    result.set(param.getAttribute('name')!.toLowerCase(), { doc: markdown(param), flags });
  }
  return result;
}

const common = new Map(
  ['commonparams', 'componentstasksparams', 'scriptcheck', 'scriptinstall', 'scriptonlog']
    .filter((name) => topics.has(name))
    .flatMap((name) => [...helpParameters(name)].map(([key, value]) => [key, { ...value, topic: name }] as const)),
);

/** Values that are not flags. Each is checked against the compiler source. */
function checked(values: string[]): Documented[] {
  for (const value of values) {
    if (!compiler.toLowerCase().includes(`'${value.toLowerCase()}'`)) {
      throw new Error(`The compiler source does not mention '${value}'`);
    }
  }
  return values.map((name) => ({ name }));
}

const ATTRIBUTES = checked(['readonly', 'hidden', 'system', 'notcontentindexed']);
const ROOTS = checked(['HKA', 'HKCR', 'HKCU', 'HKLM', 'HKU', 'HKCC'])
  .flatMap(({ name }) => [name, `${name}32`, `${name}64`].map((n) => ({ name: n })));
const FIXED_VALUES: Record<string, Documented[]> = {
  'dirs.attribs': ATTRIBUTES,
  'files.attribs': ATTRIBUTES,
  'registry.root': ROOTS,
  'registry.valuetype': checked(['none', 'string', 'expandsz', 'multisz', 'dword', 'qword', 'binary']),
  'installdelete.type': checked(['files', 'filesandordirs', 'dirifempty']),
  'uninstalldelete.type': checked(['files', 'filesandordirs', 'dirifempty']),
};

/** Reading the help removes flag lists from it, so each topic is read once. */
const helpCache = new Map<string, Map<string, HelpParameter>>();

function entrySection(name: string, proc: string, topicName: string, parametersTopic = topicName): Section {
  const { parameters, flags } = compilerSection(proc);
  let help = helpCache.get(parametersTopic);
  if (!help) helpCache.set(parametersTopic, help = helpParameters(parametersTopic));
  return {
    name,
    kind: 'entries',
    doc: firstParagraphs(topicName),
    topic: topicName,
    parameters: parameters.map((parameter): Parameter => {
      const key = parameter.name.toLowerCase();
      const own = help.get(key);
      const entry = own ?? common.get(key);
      const values = key === 'flags'
        ? flags.map((flag): Documented => ({
          name: flag,
          doc: own?.flags.get(flag) ?? (flag === 'showcheckbox' ? 'Old name of `postinstall`.' : undefined),
        }))
        : FIXED_VALUES[`${name.toLowerCase()}.${key}`];
      return {
        name: parameter.name,
        ...(parameter.required && { required: true }),
        doc: entry?.doc,
        topic: own ? topicName : common.get(key)?.topic,
        ...(values && { values }),
      };
    }),
  };
}

const sections: Section[] = [
  { name: 'Setup', kind: 'settings', doc: firstParagraphs('setupsection'), topic: 'setupsection' },
  entrySection('Types', 'EnumTypesProc', 'typessection'),
  entrySection('Components', 'EnumComponentsProc', 'componentssection'),
  entrySection('Tasks', 'EnumTasksProc', 'taskssection'),
  entrySection('Dirs', 'EnumDirsProc', 'dirssection'),
  entrySection('ISSigKeys', 'EnumISSigKeysProc', 'issigkeyssection'),
  entrySection('Files', 'EnumFilesProc', 'filessection'),
  entrySection('Icons', 'EnumIconsProc', 'iconssection'),
  entrySection('INI', 'EnumINIProc', 'inisection'),
  entrySection('InstallDelete', 'EnumDeleteProc', 'installdeletesection', 'uninstalldeletesection'),
  entrySection('Languages', 'EnumLanguagesProc', 'languagessection'),
  { name: 'Messages', kind: 'messages', doc: firstParagraphs('messagessection'), topic: 'messagessection' },
  { name: 'CustomMessages', kind: 'messages', doc: firstParagraphs('custommessagessection'), topic: 'custommessagessection' },
  { name: 'LangOptions', kind: 'settings', doc: firstParagraphs('langoptionssection'), topic: 'langoptionssection' },
  entrySection('Registry', 'EnumRegistryProc', 'registrysection'),
  entrySection('Run', 'EnumRunProc', 'runsection'),
  entrySection('UninstallDelete', 'EnumDeleteProc', 'uninstalldeletesection'),
  entrySection('UninstallRun', 'EnumRunProc', 'runsection'),
  { name: 'Code', kind: 'code', doc: firstParagraphs('scriptcreating', 1), topic: 'scriptcreating' },
];

// ----------------------------------------------------- [Setup] directives

const obsoleteInCompiler = new Set(
  // One or more labels, directly followed by the warning.
  [...compiler.matchAll(/((?:\n +(?:ss|ls)\w+,?)+): begin\n +WarningsList\.Add\(Format\(SCompilerEntryObsolete/g)]
    .flatMap((m) => [...m[1]!.matchAll(/\n +(?:ss|ls)(\w+)/g)].map((n) => n[1]!)),
);

const directiveHelp = new Map(
  descendants(setupHelp, 'setuptopic').map((t) => [t.getAttribute('directive')!, t]),
);
const directiveNames = new Set([
  ...enumNames('Projects/Src/Shared.SetupSectionDirectives.pas', 'ss').map((e) => e.name),
  ...directiveHelp.keys(),
]);
const compilerDirectives = new Set(enumNames('Projects/Src/Shared.SetupSectionDirectives.pas', 'ss').map((e) => e.name));

const setupDirectives = [...directiveNames].sort().map((name): Directive => {
  const help = directiveHelp.get(name);
  const valid = help && child(help, 'setupvalid');
  const defaultValue = help && child(help, 'setupdefault');
  const values = valid
    ? descendants(valid, 'tt')
      .filter((tt) => childElements(tt).length === 0)
      .map(textOf)
      .filter((v) => /^[a-z][\w/]*$/i.test(v) && !/^(bb|gg|rr)$/.test(v))
    : [];
  return {
    name,
    ...(help && { doc: markdown(required(child(help, 'body'), `${name} body`)), topic: `setup_${name.toLowerCase()}` }),
    ...(valid && { valid: markdown(valid) }),
    ...(defaultValue && textOf(defaultValue) && { default: markdown(defaultValue) }),
    ...(values.length > 0 && { values: [...new Set(values)] }),
    ...(valid && textOf(valid) === 'yes or no' && { isBoolean: true }),
    ...((obsoleteInCompiler.has(name) || !compilerDirectives.has(name)) && { obsolete: true }),
  };
});

const langOptions = enumNames('Projects/Src/Shared.LangOptionsSectionDirectives.pas', 'ls').map(({ name, comment }): Directive => ({
  name,
  topic: 'langoptionssection',
  ...((comment.includes('obsolete') || obsoleteInCompiler.has(name)) && { obsolete: true }),
}));
const langOptionsBody = required(child(topic('langoptionssection'), 'body'), 'langoptions body');
for (const item of descendants(langOptionsBody, 'li').concat(descendants(langOptionsBody, 'p'))) {
  const option = langOptions.find((o) => !o.doc && new RegExp(`^(The )?${o.name}\\b`).test(textOf(item)));
  if (option) option.doc = markdown(item);
}

const architectures = descendants(topic('archidentifiers'), 'dt').map((dt): Documented => {
  let dd: Node | null = dt.nextSibling;
  while (dd && !(isElement(dd) && dd.tagName === 'dd')) dd = dd.nextSibling;
  return { name: textOf(dt), doc: dd ? markdown(dd as Element) : undefined, topic: 'archidentifiers' };
});

// ------------------------------------------------------------- Constants

const constants: Constant[] = [];
for (const dt of descendants(topic('consts'), 'dt')) {
  let dd: Node | null = dt.nextSibling;
  while (dd && !(isElement(dd) && dd.tagName === 'dd')) dd = dd.nextSibling;
  const doc = dd ? markdown(dd as Element) : undefined;
  for (const form of textOf(dt).match(/\{(?:[^{}]|\{[^}]*\})*\}/g) ?? []) {
    const name = /^\{(%|\w+|\\)/.exec(form)?.[1];
    if (!name) continue;
    const existing = constants.find((c) => c.name === name);
    if (existing) existing.form += ` or ${form}`;
    else constants.push({ name, form, doc, topic: 'consts' });
  }
}
// The compiler accepts this one, but the help does not list it.
constants.push(...checked(['autofavorites']).map(({ name }) => ({ name, form: `{${name}}` })));
// The "auto" constants and the names from before Inno Setup 6 are in tables.
for (const row of descendants(topic('consts'), 'tr')) {
  const cells = childElements(row, 'td').map(textOf);
  const [name, first, second] = cells;
  if (!name || !first || !/^\w+$/.test(name)) continue;
  constants.push({
    name,
    form: `{${name}}`,
    doc: second
      ? `\`{${first}}\` in administrative install mode, \`{${second}}\` in non administrative install mode.`
      : `Old name of \`{${first}}\`.`,
    topic: 'consts',
    ...(!second && { replacement: first }),
  });
}
{
  const scripted = topic('scriptconstants');
  constants.push({
    name: 'code',
    form: '{code:FunctionName|Param}',
    doc: firstParagraphsOf(required(child(scripted, 'body'), 'scriptconstants body')),
    topic: 'scriptconstants',
  });
}
function firstParagraphsOf(body: Element): string {
  return childElements(body).filter((e) => e.tagName !== 'precode').slice(0, 5).map((e) => inline(e).trim()).join('\n\n');
}

// -------------------------------------------------------------- Messages

const isl = read('Files/Default.isl');
function islSection(name: string): NamedValue[] {
  const text = required(new RegExp(`^\\[${name}\\]\\n([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, 'm').exec(isl)?.[1], name);
  return [...text.matchAll(/^(\w+)=(.*)$/gm)].map((m) => ({ name: m[1]!, detail: m[2]! }));
}
const messageTexts = new Map(islSection('Messages').map((m) => [m.name, m.detail]));
const messages = enumNames('Projects/Src/Shared.SetupMessageIDs.pas', 'msg').map(({ name }): NamedValue => ({
  name,
  detail: messageTexts.get(name) ?? '',
}));

// --------------------------------------------------------- Pascal Script

const joinDocs = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join('\n\n');

const functionHelp = parseXml('ISHelp/isxfunc.xml');
const functions = descendants(functionHelp, 'function').map((f): Routine => {
  const part = (name: string, title = ''): string | undefined => {
    const element = child(f, name);
    const text = element && markdown(element);
    return text ? title + text : undefined;
  };
  const name = textOf(required(child(f, 'name'), 'function name'));
  return {
    name,
    prototype: textOf(required(child(f, 'prototype'), `${name} prototype`)),
    doc: joinDocs(part('description'), part('remarks', '**Remarks**\n\n'), part('example', '**Example**\n\n')),
    topic: `isxfunc_${name.toLowerCase()}`,
  };
});

const events = descendants(topic('scriptevents'), 'dt').map((dt): Routine => {
  const prototype = textOf(dt);
  const dd = dt.nextSibling && isElement(dt.nextSibling) ? dt.nextSibling : dt.nextSibling?.nextSibling;
  return {
    name: required(/^(?:function|procedure) (\w+)/.exec(prototype)?.[1], prototype),
    prototype,
    doc: dd && isElement(dd) ? markdown(dd) : undefined,
    topic: 'scriptevents',
  };
});

const pascalConstants = new Map<string, string>();
const types: PascalType[] = [];
{
  const text = read('ISHelp/isxclasses.pas');
  for (const [, type, values] of text.matchAll(/\{\s*([\w ]+?) values:\s*([^}]*)\}/g)) {
    for (const value of values!.split(',')) pascalConstants.set(value.trim(), type!.trim());
  }
  const plain = text.replace(/\{[^}]*\}/g, '');
  for (const [, name, rest] of plain.matchAll(/^(\w+) = (class(?:\(\w+\))?\n[\s\S]*?^end;|[^\n]*;)/gm)) {
    const parent = /^class\((\w+)\)/.exec(rest!)?.[1];
    if (rest!.startsWith('class')) {
      const members: Member[] = [];
      for (const line of rest!.split('\n').slice(1, -1).map((l) => l.trim()).filter(Boolean)) {
        const match = /^(property|function|procedure|constructor|destructor) (\w+)/.exec(line);
        if (match) members.push({ name: match[2]!, kind: match[1] === 'property' ? 'property' : 'method', declaration: line });
      }
      types.push({ name: name!, declaration: `${name} = class${parent ? `(${parent})` : ''}`, ...(parent && { parent }), members });
    } else {
      const values = /^\(([^)]*)\);$/.exec(rest!)?.[1]?.split(',').map((v) => v.trim());
      types.push({ name: name!, declaration: `${name} = ${rest}`, ...(values && { values }) });
      for (const value of values ?? []) pascalConstants.set(value, name!);
    }
  }
  const scriptFunc = read('Projects/Src/Compiler.ScriptFunc.pas');
  for (const [, name] of scriptFunc.matchAll(/RegisterConst\('(\w+)'/g)) {
    if (!pascalConstants.has(name!)) pascalConstants.set(name!, 'Integer');
  }
  // Global objects and types that the help only mentions in passing.
  for (const { name } of messages) pascalConstants.set(`msg${name}`, 'TSetupMessageID');
}

// Types that the compiler registers itself.
for (const [, name, definition] of read('Projects/Src/Compiler.ScriptFunc.pas').matchAll(/RegisterType\('(\w+)',\s*((?:'[^']*'\s*\+?\s*)+)\)/g)) {
  if (name!.startsWith('TTest') || types.some((t) => t.name === name)) continue;
  const declaration = strings(definition!).join(' ').replace(/\s+/g, ' ').replace(/;$/, '');
  const values = /^\((.*)\)$/.exec(declaration)?.[1]?.split(',').map((v) => v.trim());
  const fields = /^record (.*) end$/.exec(declaration)?.[1]?.split(';').map((f) => f.trim()).filter(Boolean);
  types.push({
    name: name!,
    declaration: `${name} = ${declaration};`,
    ...(values && { values }),
    ...(fields && { members: fields.map((f): Member => ({ name: f.split(':')[0]!, kind: 'property', declaration: f })) }),
  });
  for (const value of values ?? []) pascalConstants.set(value, name!);
}

// Enumerations such as TSetupStep are registered from Delphi types, so their values are listed here
// and checked against the help.
for (const [type, values] of Object.entries({
  TSetupStep: ['ssPreInstall', 'ssInstall', 'ssPostInstall', 'ssDone'],
  TUninstallStep: ['usAppMutexCheck', 'usUninstall', 'usPostUninstall', 'usDone'],
  TSetupProcessorArchitecture: ['paUnknown', 'paX86', 'paX64', 'paArm32', 'paArm64'],
  TDotNetVersion: [
    'net11', 'net20', 'net30', 'net35', 'net4Client', 'net4Full', 'net45', 'net451', 'net452', 'net46', 'net461',
    'net462', 'net47', 'net471', 'net472', 'net48', 'net481',
  ],
  TPathRedirTargetProcess: ['tpCurrent', 'tpNativeBit', 'tp32Bit'],
  TMsgBoxType: ['mbInformation', 'mbConfirmation', 'mbError', 'mbCriticalError'],
})) {
  const help = `${read('ISHelp/isx.xml')}${read('ISHelp/isxfunc.xml')}`;
  for (const value of values) if (!help.includes(value)) throw new Error(`${value} is not in the help`);
  types.push({ name: type, declaration: `${type} = (${values.join(', ')});`, values });
  for (const value of values) pascalConstants.set(value, type);
}

// --------------------------------------------------------- Preprocessor

const isppHelp = parseXml('ISHelp/ispp.xml');
const isppTopics = new Map(descendants(isppHelp, 'topic').map((t) => [t.getAttribute('id')!, t]));

const isppTopic = (element: Element): string => element.getAttribute('id')!.toLowerCase();

function isppDoc(element: Element): string {
  const description = child(element, 'description');
  const extra = childElements(element, 'section')
    .filter((s) => !/See also|Prototype/i.test(s.getAttribute('title') ?? ''))
    .map((s) => `**${s.getAttribute('title')}**\n\n${markdown(s)}`);
  return joinDocs(description && markdown(description), ...extra);
}

const directives: Documented[] = [];
for (const element of childElements(required(isppTopics.get('directives'), 'ispp directives'), 'topic')) {
  const title = textOf(required(child(element, 'title'), 'directive title'));
  for (const [, name] of title.matchAll(/#(\w+)/g)) {
    directives.push({ name: name!, doc: isppDoc(element), topic: isppTopic(element) });
  }
}

const isppFunctions = childElements(required(isppTopics.get('funcs'), 'ispp funcs'), 'topic').flatMap((element): Routine[] => {
  const prototype = childElements(element, 'section').find((s) => s.getAttribute('title') === 'Prototype');
  if (!prototype) return [];
  const signature = textOf(prototype);
  const name = textOf(required(child(element, 'title'), 'function title')).split(/[\s,(]/)[0]!;
  return [{ name, prototype: signature, doc: isppDoc(element), topic: isppTopic(element) }];
});

const variables: Documented[] = [];
for (const row of descendants(required(isppTopics.get('predefinedvars'), 'predefinedvars'), 'tr')) {
  const cells = childElements(row);
  const name = cells[0] && textOf(cells[0]);
  if (name && /^\w+$/.test(name) && cells[1]) {
    variables.push({ name, doc: markdown(cells[1]), topic: 'predefinedvars' });
  }
}

const isppConstants = [...read('Files/ISPPBuiltins.iss').matchAll(/^#define (\w+)[ \t]+([^\\\n(]+?)\s*$/gm)]
  .map((m): NamedValue => ({ name: m[1]!, detail: m[2]! }))
  .filter((c) => !c.name.startsWith('_') && !['private', 'public', 'protected'].includes(c.name));

// ---------------------------------------------------------------- Output

const git = (...args: string[]): string => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
const data: InnoSetupData = {
  notice: 'Generated from the help and source code of Inno Setup. This is a modified version, converted to Markdown and ' +
    'shortened. Copyright (C) 1997-2026 Jordan Russell. Portions Copyright (C) 2000-2026 Martijn Laan. ' +
    'See LICENSE-InnoSetup.txt. The MIT licence of this project does not cover it.',
  version: git('describe', '--tags', '--always').replace(/^is-/, '').replaceAll('_', '.'),
  commit: git('rev-parse', 'HEAD'),
  sections,
  setupDirectives,
  langOptions,
  constants,
  messages,
  customMessages: islSection('CustomMessages'),
  events,
  functions,
  types,
  pascalVariables: ['WizardForm', 'UninstallProgressForm'].map((name) => {
    if (!types.some((t) => t.name === `T${name}`)) throw new Error(`No class for ${name}`);
    return { name, detail: `T${name}` };
  }),
  pascalConstants: [...pascalConstants].map(([name, detail]) => ({ name, detail })),
  architectures,
  preprocessor: { directives, functions: isppFunctions, variables, constants: isppConstants },
};

const target = join(import.meta.dirname, '../data');
writeFileSync(join(target, 'innosetup.json'), `${JSON.stringify(data, null, 1)}\n`);
writeFileSync(join(target, 'LICENSE-InnoSetup.txt'), read('license.txt'));

const count = (value: unknown[]): number => value.length;
console.log(`Inno Setup ${data.version}:`, {
  sections: count(sections), setupDirectives: count(setupDirectives), langOptions: count(langOptions), constants: count(constants),
  messages: count(messages), customMessages: count(data.customMessages), events: count(events), functions: count(functions),
  types: count(types), pascalConstants: count(data.pascalConstants), architectures: count(architectures),
  isppDirectives: count(directives), isppFunctions: count(isppFunctions), isppVariables: count(variables), isppConstants: count(isppConstants),
});
