import type { ParameterInformation, Position, SignatureHelp } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { Reference } from './data.ts';
import type { TypeResolver } from './pascal-types.ts';
import { describe, type Target } from './describe.ts';
import { sectionAt, trailingExpression } from './context.ts';
import type { OpenScript, Workspace } from './workspace.ts';

const MAX_LINES = 30;

/** Finds the call that the end of the text is in: what is called and which argument this is. */
export function enclosingCall(text: string): { callee: string; argument: number } | undefined {
  // Positions of open brackets, with the number of commas since each.
  const open: { index: number; commas: number }[] = [];
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quote) {
      if (char === quote || char === '\n') quote = '';
    } else if (char === "'" || char === '"') quote = char;
    else if (text.startsWith('//', i)) i = (text.indexOf('\n', i) + 1 || text.length + 1) - 1;
    else if (char === '(' || char === '[') open.push({ index: i, commas: 0 });
    else if (char === ')' || char === ']') open.pop();
    else if (char === ',' && open.length > 0) open.at(-1)!.commas++;
    else if (char === ';' && text[i + 1] !== ')') open.length = 0;
  }
  // An argument can be a set or an open array: Format('%d', [1, 2
  const call = open.findLast(({ index }) => text[index] === '(');
  if (!call) return undefined;
  const callee = trailingExpression(text.slice(0, call.index).trimEnd());
  return /^[A-Za-z_]/.test(callee) ? { callee, argument: call.commas } : undefined;
}

/** One item for each parameter, as ranges in the prototype. */
export function parametersOf(prototype: string): ParameterInformation[] {
  const start = prototype.indexOf('(');
  const end = prototype.lastIndexOf(')');
  if (start < 0 || end < start) return [];
  const parameters: ParameterInformation[] = [];
  let offset = start + 1;
  for (const part of prototype.slice(start + 1, end).split(/[,;]/)) {
    const leading = part.length - part.trimStart().length;
    if (part.trim()) parameters.push({ label: [offset + leading, offset + part.trimEnd().length] });
    offset += part.length + 1;
  }
  return parameters;
}

export function signatureHelp(
  reference: Reference, workspace: Workspace, types: TypeResolver, script: OpenScript, position: Position,
): SignatureHelp | null {
  const text = textBefore(script.document, position);
  const call = enclosingCall(text);
  if (!call) return null;

  const line = text.slice(text.lastIndexOf('\n') + 1);
  const inline = line.lastIndexOf('{#');
  const isPreprocessor = /^\s*#\s*[a-z]/i.test(line) || (inline >= 0 && !line.slice(inline).includes('}'));

  const signature = (label: string, target?: Target): SignatureHelp | null => {
    const parameters = parametersOf(label);
    if (parameters.length === 0) return null;
    const documentation = target && describe(reference, target)?.replace(/^```iss\n[\s\S]*?\n```\s*/, '');
    return {
      signatures: [{ label, parameters, ...(documentation && { documentation: { kind: 'markdown', value: documentation } }) }],
      activeSignature: 0,
      activeParameter: Math.min(call.argument, parameters.length - 1),
    };
  };

  const dot = call.callee.lastIndexOf('.');
  if (dot > 0) {
    const name = call.callee.slice(dot + 1).toLowerCase();
    const member = types.members(script, position, call.callee.slice(0, dot)).find((m) => m.name.toLowerCase() === name);
    return member && /^(function|procedure|constructor)/.test(member.declaration) ? signature(member.declaration) : null;
  }
  if (isPreprocessor) {
    const [macro] = workspace.find(script, position, 'preprocessor', call.callee);
    if (macro) return macro.type === 'macro' ? signature(macro.declaration.replace(/^#define\s+/i, '')) : null;
    const builtIn = reference.preprocessorFunctions.get(call.callee);
    return builtIn ? signature(builtIn.prototype, { kind: 'preprocessorFunction', name: builtIn.name }) : null;
  }
  const routine = workspace.find(script, position, 'code', call.callee).find((s) => s.type === 'routine');
  // The cursor is in the declaration itself.
  if (routine?.nameRange.start.line === position.line && routine.uri === script.uri) return null;
  if (routine) return signature(routine.declaration);
  const builtIn = reference.functions.get(call.callee);
  return builtIn ? signature(builtIn.prototype, { kind: 'function', name: builtIn.name }) : null;
}

function textBefore(document: TextDocument, position: Position): string {
  const isCode = sectionAt(document, position.line) === 'code';
  const start = { line: isCode ? Math.max(0, position.line - MAX_LINES) : position.line, character: 0 };
  return document.getText({ start, end: position });
}
