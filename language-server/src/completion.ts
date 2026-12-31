import {
  type CompletionItem, CompletionItemKind, CompletionItemTag, InsertTextFormat, type Position,
} from 'vscode-languageserver';
import type { Context } from './context.ts';
import { contextAt, lineAt } from './context.ts';
import type { Reference } from './data.ts';
import type { Parameter } from './data-types.ts';
import { describe, describeSymbol, findParameter, type Target } from './describe.ts';
import type { TypeResolver } from './pascal-types.ts';
import { CODE_PARAMETERS, NAME_PARAMETERS } from './resolve.ts';
import {
  DECLARATION_SNIPPETS, ENTRY_SNIPPETS, PREPROCESSOR_SNIPPETS, SECTION_SNIPPETS, type Snippet, STATEMENT_SNIPPETS,
} from './snippets.ts';
import type { ScriptSymbol, SymbolType } from './symbols.ts';
import type { OpenScript, Workspace } from './workspace.ts';

const KEYWORDS = [
  'and', 'array', 'as', 'begin', 'break', 'case', 'const', 'continue', 'div', 'do', 'downto', 'else', 'end', 'except', 'exit',
  'external', 'False', 'finally', 'for', 'forward', 'function', 'if', 'in', 'is', 'mod', 'nil', 'not', 'of', 'or', 'out',
  'procedure', 'record', 'repeat', 'Result', 'set', 'shl', 'shr', 'then', 'to', 'True', 'try', 'type', 'until', 'var', 'while',
  'with', 'xor',
];
const SIMPLE_TYPES = [
  'AnsiString', 'Boolean', 'Byte', 'Cardinal', 'Char', 'Currency', 'Double', 'Extended', 'Int64', 'Integer', 'LongBool',
  'LongInt', 'LongWord', 'NativeInt', 'NativeUInt', 'PAnsiChar', 'ShortInt', 'Single', 'SmallInt', 'String', 'UInt64', 'Variant', 'Word',
];

/** Parameters whose values are not written in quotes. */
const UNQUOTED = new Set([
  'flags', 'components', 'tasks', 'languages', 'types', 'attribs', 'permissions', 'check', 'beforeinstall', 'afterinstall',
  'onlog', 'root', 'valuetype', 'type', 'minversion', 'onlybelowversion', 'iconindex', 'extradiskspacerequired',
  'externalsize', 'issigallowedkeys', 'copymode',
]);

const SYMBOL_KINDS: Readonly<Record<SymbolType, CompletionItemKind>> = {
  define: CompletionItemKind.Constant,
  macro: CompletionItemKind.Function,
  sub: CompletionItemKind.Function,
  routine: CompletionItemKind.Function,
  constant: CompletionItemKind.Constant,
  type: CompletionItemKind.Class,
  variable: CompletionItemKind.Variable,
  parameter: CompletionItemKind.Variable,
  enumValue: CompletionItemKind.EnumMember,
  entry: CompletionItemKind.Reference,
  message: CompletionItemKind.Text,
};

const escapeSnippet = (text: string): string => text.replace(/[\\$}]/g, '\\$&');

export interface CompletionOptions { snippets: boolean; triggerCharacter?: string }

interface Draft extends Omit<CompletionItem, 'textEdit'> {
  text?: string;
  /** Used instead of text by editors that support snippets. */
  snippet?: string;
  target?: Target;
}

export class Completer {
  readonly #reference: Reference;
  readonly #workspace: Workspace;
  readonly #types: TypeResolver;

  constructor(reference: Reference, workspace: Workspace, types: TypeResolver) {
    this.#reference = reference;
    this.#workspace = workspace;
    this.#types = types;
  }

  complete(script: OpenScript, position: Position, options: CompletionOptions): CompletionItem[] {
    const context = contextAt(script.document, script.tree.rootNode, position);
    if (!context || !isWantedAfter(options.triggerCharacter, context)) return [];
    const start = { line: position.line, character: position.character - context.prefix.length };
    const range = { start, end: position };
    const rest = lineAt(script.document, position.line).slice(position.character);

    return this.#drafts(script, position, context, rest).map(({ text, snippet, target, ...item }): CompletionItem => {
      const isSnippet = options.snippets && snippet !== undefined;
      return {
        ...item,
        ...(isSnippet && { insertTextFormat: InsertTextFormat.Snippet }),
        textEdit: { range, newText: isSnippet ? snippet : (text ?? item.label) },
        ...(target && { data: target }),
      };
    }).filter((item) => options.snippets || item.kind !== CompletionItemKind.Snippet);
  }

  /** Adds the documentation, which is left out of the list because it is large. */
  resolve(item: CompletionItem): CompletionItem {
    const documentation = item.data && describe(this.#reference, item.data as Target);
    return documentation ? { ...item, documentation: { kind: 'markdown', value: documentation } } : item;
  }

  #drafts(script: OpenScript, position: Position, context: Context, rest: string): Draft[] {
    const reference = this.#reference;
    const symbols = (namespace: ScriptSymbol['namespace']): Draft[] =>
      unique(this.#workspace.visibleSymbols(script, position, namespace)).map((symbol) => symbolDraft(symbol));

    switch (context.kind) {
      case 'section': {
        const close = rest.startsWith(']') ? '' : ']';
        return reference.sections.values().map((section) => ({
          label: section.name, kind: CompletionItemKind.Module, text: `${section.name}${close}`, target: { kind: 'section', name: section.name },
        }));
      }
      case 'topLevel':
        return snippets(SECTION_SNIPPETS);
      case 'preprocessorDirective':
        return reference.preprocessorDirectives.values().map((directive) => ({
          label: directive.name, kind: CompletionItemKind.Keyword, snippet: PREPROCESSOR_SNIPPETS[directive.name],
          target: { kind: 'preprocessorDirective', name: directive.name },
        }));
      case 'preprocessorExpression':
        return [
          ...symbols('preprocessor'),
          ...reference.preprocessorFunctions.values().map((routine): Draft => ({
            label: routine.name, kind: CompletionItemKind.Function, detail: routine.prototype, target: { kind: 'preprocessorFunction', name: routine.name },
          })),
          ...reference.preprocessorVariables.values().map((variable): Draft => ({
            label: variable.name, kind: CompletionItemKind.Variable, target: { kind: 'preprocessorVariable', name: variable.name },
          })),
          ...reference.preprocessorConstants.values().map((constant): Draft => ({
            label: constant.name, kind: CompletionItemKind.Constant, detail: constant.detail, target: { kind: 'preprocessorConstant', name: constant.name },
          })),
        ];
      case 'constant':
        return this.#constants(rest);
      case 'customMessage': {
        const close = rest.startsWith('}') || rest.startsWith(',') ? '' : '}';
        return [
          ...symbols('messages'),
          ...reference.customMessages.values().map((message): Draft => ({
            label: message.name, kind: CompletionItemKind.Text, detail: message.detail, target: { kind: 'message', name: message.name },
          })),
        ].map((draft) => ({ ...draft, text: `${draft.label}${close}` }));
      }
      case 'codeConstant':
        return this.#workspace.visibleSymbols(script, position, 'code')
          .filter((s) => s.type === 'routine' && s.valueType?.toLowerCase() === 'string').map((s) => symbolDraft(s));
      case 'directiveName':
        return this.#directiveNames(context.section, rest);
      case 'directiveValue':
        return this.#directiveValues(context.section, context.directive, context.used);
      case 'messageName':
        return [...(context.section === 'messages' ? reference.messages : reference.customMessages).values()].map((message) => ({
          label: message.name, kind: CompletionItemKind.Property, detail: message.detail, target: { kind: 'message', name: message.name },
          text: rest.trimStart().startsWith('=') ? message.name : `${message.name}=`,
        }));
      case 'parameterName':
        return this.#parameterNames(context, rest);
      case 'parameterValue': {
        const key = context.parameter.toLowerCase();
        const namespace = NAME_PARAMETERS[key];
        if (namespace) {
          return symbols(namespace).filter((d) => key === 'components' || key === 'tasks' || !context.used.includes(d.label.toLowerCase()));
        }
        if (CODE_PARAMETERS.has(key)) {
          return [
            ...this.#workspace.visibleSymbols(script, position, 'code').filter((s) => s.type === 'routine').map((s) => symbolDraft(s)),
            ...(key === 'check' ? this.#functions().filter((d) => d.detail?.endsWith(': Boolean;')) : []),
          ];
        }
        return (findParameter(reference, context.section, context.parameter)?.values ?? [])
          .filter((value) => !context.used.includes(value.name.toLowerCase()))
          .map((value) => ({
            label: value.name, kind: CompletionItemKind.EnumMember,
            target: { kind: 'parameterValue', section: context.section, parameter: context.parameter, name: value.name },
          }));
      }
      case 'member':
        return this.#types.members(script, position, context.object).map((member) => ({
          label: member.name,
          kind: /^(function|procedure|constructor|destructor)\b/.test(member.declaration) ? CompletionItemKind.Method : CompletionItemKind.Property,
          detail: member.declaration,
          ...(!member.symbol && { target: { kind: 'member', owner: member.owner, name: member.name } }),
        }));
      case 'code':
        return this.#code(script, position, context, symbols('code'));
    }
  }

  #constants(rest: string): Draft[] {
    const isClosed = rest.startsWith('}');
    return this.#reference.constants.values().filter((c) => c.name !== '\\').map((constant): Draft => {
      const [, args] = /^\{\w+:(.*?)\}/.exec(constant.form.split(' or ').at(-1)!) ?? [];
      const close = isClosed ? '' : '}';
      const base: Draft = {
        label: constant.name, kind: CompletionItemKind.Constant, detail: constant.form, target: { kind: 'constant', name: constant.name },
        ...(constant.replacement && { tags: [CompletionItemTag.Deprecated], sortText: `z${constant.name}` }),
      };
      if (constant.name === '%') {
        return { ...base, label: '%NAME', text: `%${close}`, snippet: `%\${1:NAME}${isClosed ? '' : '\\}'}` };
      }
      // Only the arguments that are always needed are filled in.
      const needed = args?.split('|')[0]?.split(',').filter((a) => a !== 'Arguments');
      return needed
        ? {
          ...base, text: `${constant.name}:${isClosed ? '' : '}'}`,
          snippet: `${constant.name}:${needed.map((a, i) => `\${${i + 1}:${escapeSnippet(a)}}`).join(',')}${isClosed ? '' : '\\}'}`,
        }
        : { ...base, text: `${constant.name}${close}` };
    });
  }

  #directiveNames(section: string, rest: string): Draft[] {
    const suffix = rest.trimStart().startsWith('=') ? '' : '=';
    return [
      ...(this.#reference.directives(section)?.values() ?? []).filter((d) => !d.obsolete).map((directive): Draft => ({
        label: directive.name, kind: CompletionItemKind.Property, text: `${directive.name}${suffix}`,
        target: { kind: 'directive', section, name: directive.name },
      })),
      ...snippets(SECTION_SNIPPETS),
    ];
  }

  #directiveValues(section: string, name: string, used: string[]): Draft[] {
    const directive = this.#reference.directives(section)?.get(name);
    if (!directive) return [];
    if (/^architectures/i.test(name)) {
      return [
        ...this.#reference.architectures.values().map((a): Draft => ({
          label: a.name, kind: CompletionItemKind.EnumMember, target: { kind: 'architecture', name: a.name },
        })),
        ...['and', 'or', 'not'].map((label): Draft => ({ label, kind: CompletionItemKind.Keyword })),
      ];
    }
    const fallback = directive.default?.replaceAll('`', '');
    return (directive.values ?? []).filter((v) => !used.includes(v.toLowerCase())).map((value) => ({
      label: value, kind: CompletionItemKind.EnumMember, ...(value === fallback && { detail: 'default' }),
    }));
  }

  #parameterNames(context: Extract<Context, { kind: 'parameterName' }>, rest: string): Draft[] {
    const parameters = this.#reference.sections.get(context.section)?.parameters ?? [];
    const hasColon = rest.trimStart().startsWith(':');
    const isStart = context.used.length === 0;
    return [
      ...parameters.filter((p) => p.doc && !context.used.includes(p.name.toLowerCase())).map((parameter, index): Draft => ({
        label: parameter.name,
        kind: CompletionItemKind.Field,
        ...(parameter.required && { detail: 'required' }),
        sortText: `${parameter.required ? 0 : 1}${String(index).padStart(2, '0')}`,
        target: { kind: 'parameter', section: context.section, name: parameter.name },
        ...(!hasColon && parameterText(parameter)),
      })),
      ...(isStart ? [...snippets(ENTRY_SNIPPETS[context.section] ?? []), ...snippets(SECTION_SNIPPETS)] : []),
    ];
  }

  #functions(): Draft[] {
    return this.#reference.functions.values().map((routine) => ({
      label: routine.name, kind: CompletionItemKind.Function, detail: routine.prototype, target: { kind: 'function', name: routine.name },
    }));
  }

  #code(script: OpenScript, position: Position, context: Extract<Context, { kind: 'code' }>, symbols: Draft[]): Draft[] {
    const reference = this.#reference;
    const known = new Set(this.#workspace.visibleSymbols(script, position, 'code').filter((s) => s.type === 'routine').map((s) => s.name.toLowerCase()));
    const events = (withKeyword: boolean): Draft[] => reference.events.values()
      .filter((event) => !known.has(event.name.toLowerCase()))
      .filter((event) => !context.routine || event.prototype.startsWith(context.routine))
      .map((event) => {
        const header = withKeyword ? event.prototype : event.prototype.replace(/^\w+ /, '');
        return {
          label: event.name, kind: CompletionItemKind.Event, detail: event.prototype, target: { kind: 'event', name: event.name },
          text: header, snippet: `${escapeSnippet(header)}\nbegin\n  $0\nend;`,
        };
      });
    if (context.routine) return events(false);
    return [
      ...symbols,
      ...(context.isTopLevel ? [...events(true), ...snippets(DECLARATION_SNIPPETS)] : []),
      ...(context.isStatementStart && !context.isTopLevel ? snippets(STATEMENT_SNIPPETS) : []),
      ...this.#functions(),
      ...reference.pascalVariables.values().map((v): Draft => ({
        label: v.name, kind: CompletionItemKind.Variable, detail: v.detail, target: { kind: 'pascalVariable', name: v.name },
      })),
      ...reference.types.values().map((t): Draft => ({
        label: t.name, kind: CompletionItemKind.Class, target: { kind: 'pascalType', name: t.name },
      })),
      ...reference.pascalConstants.values().map((c): Draft => ({
        label: c.name, kind: CompletionItemKind.Constant, detail: c.detail, target: { kind: 'pascalConstant', name: c.name },
      })),
      ...SIMPLE_TYPES.map((label): Draft => ({ label, kind: CompletionItemKind.Class })),
      ...KEYWORDS.map((label): Draft => ({ label, kind: CompletionItemKind.Keyword })),
    ];
  }
}

function parameterText({ name }: Parameter): Pick<Draft, 'text' | 'snippet'> {
  return UNQUOTED.has(name.toLowerCase()) ? { text: `${name}: ` } : { text: `${name}: "`, snippet: `${name}: "$1"$0` };
}

const snippets = (list: readonly Snippet[]): Draft[] => list.map((s) => ({
  label: s.label, filterText: s.filter, kind: CompletionItemKind.Snippet, detail: s.description, snippet: s.body,
}));

function symbolDraft(symbol: ScriptSymbol): Draft {
  return {
    label: symbol.name, kind: SYMBOL_KINDS[symbol.type], detail: symbol.declaration.slice(0, 200),
    // Names from the script come first.
    sortText: `${symbol.scope ? 0 : 1}${symbol.name}`,
    documentation: { kind: 'markdown', value: describeSymbol(symbol) },
  };
}

function unique(symbols: ScriptSymbol[]): ScriptSymbol[] {
  const seen = new Set<string>();
  return symbols.filter(({ name }) => {
    const isNew = !seen.has(name.toLowerCase());
    seen.add(name.toLowerCase());
    return isNew;
  });
}

/** Characters such as a space only open the list where it is likely to be wanted. */
function isWantedAfter(character: string | undefined, context: Context): boolean {
  switch (character) {
    case undefined: return true;
    case ' ':
    case ':':
    case ';':
    case ',':
      return context.kind === 'parameterName' || context.kind === 'parameterValue' || context.kind === 'directiveValue';
    case '=': return context.kind === 'directiveValue';
    case '.': return context.kind === 'member';
    case '#': return context.kind.startsWith('preprocessor');
    case '[': return context.kind === 'section';
    default: return context.kind !== 'code';
  }
}
