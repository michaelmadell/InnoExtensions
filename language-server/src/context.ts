import type { Position } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { Node } from 'web-tree-sitter';
import { ancestor, contains, rangeOf } from './syntax.ts';

/**
 * What is being typed at a position. This works on the text of the line, because a line that is
 * being typed often does not parse.
 */
export type Context =
  | { kind: 'section'; prefix: string }
  | { kind: 'preprocessorDirective'; prefix: string }
  | { kind: 'preprocessorExpression'; prefix: string }
  | { kind: 'constant'; prefix: string }
  | { kind: 'customMessage'; prefix: string }
  | { kind: 'codeConstant'; prefix: string }
  | { kind: 'directiveName'; section: string; prefix: string }
  | { kind: 'directiveValue'; section: string; directive: string; prefix: string; used: string[] }
  | { kind: 'parameterName'; section: string; prefix: string; used: string[] }
  | { kind: 'parameterValue'; section: string; parameter: string; prefix: string; used: string[]; quoted: boolean }
  | { kind: 'messageName'; section: string; prefix: string }
  | { kind: 'member'; object: string; prefix: string }
  | { kind: 'code'; prefix: string; isStatementStart: boolean; isTopLevel: boolean; routine?: 'function' | 'procedure' }
  | { kind: 'topLevel'; prefix: string };

const HEADER = /^\s*\[(\/?)([^\]]+)\]\s*$/;

export function lineAt(document: TextDocument, line: number): string {
  return document.getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } }).replace(/\r?\n$/, '');
}

/** The section that a line is in, in lower case, or '' above the first section. */
export function sectionAt(document: TextDocument, line: number): string {
  for (let current = line - 1; current >= 0; current--) {
    const header = HEADER.exec(lineAt(document, current));
    if (header) return header[1] ? '' : header[2]!.trim().toLowerCase();
  }
  return '';
}

/** The text of an entry up to the position, with the lines that it continues from. */
function entryText(document: TextDocument, position: Position): string {
  let text = lineAt(document, position.line).slice(0, position.character);
  for (let line = position.line - 1; line >= 0; line--) {
    const previous = lineAt(document, line);
    if (!/\\\s*$/.test(previous)) break;
    text = previous.replace(/\\\s*$/, ' ') + text;
  }
  return text;
}

interface EntryPosition { used: string[]; parameter?: string; value: string; quoted: boolean }

export function parseEntry(text: string): EntryPosition {
  const used: string[] = [];
  let parameter: string | undefined;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && parameter !== undefined) quoted = !quoted;
    else if (quoted) continue;
    else if (char === ':' && parameter === undefined) {
      parameter = text.slice(start, i).trim();
      used.push(parameter.toLowerCase());
      start = i + 1;
    } else if (char === ';') {
      parameter = undefined;
      start = i + 1;
    }
  }
  return { used, ...(parameter !== undefined && { parameter }), value: text.slice(start), quoted };
}

/** An unfinished {constant or {#expression at the end of the text. */
function braceContext(text: string): Context | undefined {
  const inline = text.lastIndexOf('{#');
  if (inline >= 0 && !text.slice(inline).includes('}')) {
    return { kind: 'preprocessorExpression', prefix: /\w*$/.exec(text)![0] };
  }
  // {{ stands for a brace.
  const rest = text.replaceAll('{{', '  ');
  const constant = /\{(%|\w*)$/.exec(rest);
  if (constant) return { kind: 'constant', prefix: constant[1]! };
  const message = /\{cm:(\w*)$/i.exec(rest);
  if (message) return { kind: 'customMessage', prefix: message[1]! };
  const code = /\{code:(\w*)$/i.exec(rest);
  if (code) return { kind: 'codeConstant', prefix: code[1]! };
  return undefined;
}

/** Whether a line of Pascal Script ends in a string or in a comment to the end of the line. */
function lineState(text: string): 'code' | 'string' | 'comment' {
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "'") inString = !inString;
    else if (!inString && text.startsWith('//', i)) return 'comment';
  }
  return inString ? 'string' : 'code';
}

/** The expression that ends at the end of the text, such as WizardForm.Items(1). */
export function trailingExpression(text: string): string {
  let i = text.length;
  while (i > 0) {
    const char = text[i - 1]!;
    if (char === ')' || char === ']') {
      let depth = 0;
      let j = i - 1;
      for (; j >= 0; j--) {
        if (')]'.includes(text[j]!)) depth++;
        else if ('(['.includes(text[j]!) && --depth === 0) break;
      }
      if (j < 0) return text.slice(i);
      i = j;
    } else if (/[\w.]/.test(char)) i--;
    else break;
  }
  return text.slice(i);
}

function codeContext(root: Node, position: Position, line: string): Context | undefined {
  const state = lineState(line);
  if (state === 'comment') return undefined;
  if (state === 'string') return braceContext(line.slice(line.lastIndexOf("'", line.length - 1)));

  const node = root.descendantForPosition({ row: position.line, column: Math.max(position.character - 1, 0) });
  const comment = ancestor(node, 'comment');
  if (comment) {
    const end = rangeOf(comment).end;
    if (end.line !== position.line || end.character !== position.character) return undefined;
  }

  const prefix = /\w*$/.exec(line)![0];
  // A number is not a name.
  if (/^\d/.test(prefix) || /[$#]$/.test(line.slice(0, line.length - prefix.length))) return undefined;
  const before = line.slice(0, line.length - prefix.length);
  if (/[\w)\]]\.$/.test(before)) {
    return { kind: 'member', object: trailingExpression(before.slice(0, -1)), prefix };
  }

  const routineNode = ancestor(node, 'routine');
  const isTopLevel = (!routineNode || !contains(rangeOf(routineNode), position) || position.character === prefix.length) &&
    !ancestor(node, 'block', 'type_section', 'record_type');
  const routine = /^\s*(function|procedure)\s+$/i.exec(before)?.[1]?.toLowerCase();
  return {
    kind: 'code',
    prefix,
    isStatementStart: /(^|;|\b(begin|then|do|else|try|except|finally|repeat|of)\b)\s*$/i.test(before),
    isTopLevel: isTopLevel && before.trim() === '',
    ...((routine === 'function' || routine === 'procedure') && { routine }),
  };
}

export function contextAt(document: TextDocument, root: Node, position: Position): Context | undefined {
  const line = lineAt(document, position.line).slice(0, position.character);

  const directive = /^\s*#\s*([a-z]*)$/i.exec(line);
  if (directive) return { kind: 'preprocessorDirective', prefix: directive[1]! };
  if (/^\s*#\s*[a-z]+/i.test(line)) {
    // Names inside a string are not completed.
    if (((line.match(/"/g) ?? []).length % 2) === 1 || /^\s*#\s*(error|include)\b/i.test(line)) return undefined;
    return { kind: 'preprocessorExpression', prefix: /\w*$/.exec(line)![0] };
  }
  const header = /^\s*\[(\w*)$/.exec(line);
  if (header) return { kind: 'section', prefix: header[1]! };

  const section = sectionAt(document, position.line);
  if (section === 'code') {
    const inline = braceContext(line);
    if (inline?.kind === 'preprocessorExpression') return inline;
    return codeContext(root, position, line);
  }
  if (/^\s*;/.test(line)) return undefined;
  if (section === '') return /^\s*\w*$/.test(line) ? { kind: 'topLevel', prefix: line.trim() } : undefined;

  const brace = braceContext(line);
  if (brace) return brace;

  switch (section) {
    case 'setup':
    case 'langoptions': {
      const name = /^\s*(?:\w+\.)?(\w*)$/.exec(line);
      if (name) return { kind: 'directiveName', section, prefix: name[1]! };
      const value = /^\s*(?:\w+\.)?(\w+)\s*=(.*)$/.exec(line);
      if (!value) return undefined;
      const prefix = /[^\s,=]*$/.exec(value[2]!)![0];
      const used = value[2]!.slice(0, value[2]!.length - prefix.length).toLowerCase().split(/[\s,]+/).filter(Boolean);
      return { kind: 'directiveValue', section, directive: value[1]!, prefix, used };
    }
    case 'messages':
    case 'custommessages': {
      const name = /^\s*(?:\w+\.)?(\w*)$/.exec(line);
      return name ? { kind: 'messageName', section, prefix: name[1]! } : undefined;
    }
    default: {
      const entry = parseEntry(entryText(document, position));
      if (entry.parameter === undefined) {
        const name = /^\s*(\w*)$/.exec(entry.value);
        return name ? { kind: 'parameterName', section, prefix: name[1]!, used: entry.used } : undefined;
      }
      const prefix = /[^\s,;"'(){}]*$/.exec(entry.value)![0];
      const used = entry.value.slice(0, entry.value.length - prefix.length).toLowerCase().split(/[\s,"]+/).filter(Boolean);
      return { kind: 'parameterValue', section, parameter: entry.parameter, prefix, used, quoted: entry.quoted };
    }
  }
}
