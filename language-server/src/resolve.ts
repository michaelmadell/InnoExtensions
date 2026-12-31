import type { Position, Range } from 'vscode-languageserver';
import type { Node } from 'web-tree-sitter';
import type { Reference } from './data.ts';
import { describe, findParameter, type Target } from './describe.ts';
import type { TypeResolver } from './pascal-types.ts';
import type { Namespace, ScriptSymbol } from './symbols.ts';
import { ancestor, childrenOf, contains, nodeAt, rangeOf, sectionNameOf } from './syntax.ts';
import type { OpenScript, Workspace } from './workspace.ts';

/** What the name at a position refers to. */
export interface Resolution {
  range: Range;
  /** Set if the name can be declared in the script. */
  lookup?: { namespace: Namespace; name: string };
  symbols: ScriptSymbol[];
  /** What Inno Setup itself has under this name. */
  target?: Target;
  include?: string;
}

/** Parameters that hold names from another section, or expressions of them. */
export const NAME_PARAMETERS: Readonly<Record<string, Namespace>> = {
  components: 'components',
  tasks: 'tasks',
  types: 'types',
  languages: 'languages',
  issigallowedkeys: 'issigkeys',
};

/** Parameters that call functions of the [Code] section. */
export const CODE_PARAMETERS: ReadonlySet<string> = new Set(['check', 'beforeinstall', 'afterinstall', 'onlog']);

export class Resolver {
  readonly #reference: Reference;
  readonly #workspace: Workspace;
  readonly #types: TypeResolver;

  constructor(reference: Reference, workspace: Workspace, types: TypeResolver) {
    this.#reference = reference;
    this.#workspace = workspace;
    this.#types = types;
  }

  at(script: OpenScript, position: Position): Resolution | undefined {
    const node = nodeAt(script.tree.rootNode, position);
    return node ? this.node(script, node, position) : undefined;
  }

  node(script: OpenScript, node: Node, position: Position): Resolution | undefined {
    const range = rangeOf(node);
    const documented = (target: Target): Resolution | undefined =>
      describe(this.#reference, target) === undefined ? undefined : { range, symbols: [], target };
    const named = (namespace: Namespace, name: string, ...targets: Target[]): Resolution => {
      const symbols = this.#workspace.find(script, position, namespace, name);
      const target = symbols.length === 0 ? targets.find((t) => describe(this.#reference, t) !== undefined) : undefined;
      return { range, lookup: { namespace, name }, symbols, ...(target && { target }) };
    };

    const include = ancestor(node, 'preproc_include');
    const path = include && childrenOf(include)[0];
    if (path && contains(rangeOf(path), position)) {
      return { range: rangeOf(path), symbols: [], include: path.text.slice(1, -1) };
    }

    const directive = ancestor(node, 'preproc_directive');
    const inline = ancestor(node, 'inline_emit');
    if (directive || inline) {
      if (node.type === 'identifier') {
        const name = node.text;
        return named('preprocessor', name,
          { kind: 'preprocessorFunction', name }, { kind: 'preprocessorVariable', name }, { kind: 'preprocessorConstant', name });
      }
      const word = directive && /^\s*#\s*([a-z]+)/i.exec(directive.text);
      if (directive && word) {
        const end = directive.startPosition.column + word[0].length;
        if (position.line === directive.startPosition.row && position.character <= end) {
          const found = documented({ kind: 'preprocessorDirective', name: word[1]! });
          return found && {
            ...found,
            range: { start: rangeOf(directive).start, end: { line: position.line, character: end } },
          };
        }
      }
      return undefined;
    }

    const constant = ancestor(node, 'constant');
    if (constant) return this.#constant(node, constant, documented, named);

    if (node.type === 'section_name') return documented({ kind: 'section', name: node.text.replace(/^\//, '') });
    const section = sectionNameOf(node);
    if (section === 'code') return this.#code(script, node, position, named, documented);

    const setting = ancestor(node, 'setting');
    if (setting) {
      const key = setting.childForFieldName('key');
      if (!key) return undefined;
      const name = key.text.replace(/^\w+\./, '');
      if (node.type === 'setting_key') {
        if (section === 'setup' || section === 'langoptions') return documented({ kind: 'directive', section, name });
        // Next to the script's own text, show the default that it replaces.
        const target = documented({ kind: 'message', name })?.target;
        return { ...named('messages', name), ...(target && { target }) };
      }
      if (!/^architectures/i.test(name)) return undefined;
      return this.#word(script, position, (word, wordRange) => {
        const found = documented({ kind: 'architecture', name: word });
        return found && { ...found, range: wordRange };
      });
    }

    const parameter = ancestor(node, 'parameter');
    const parameterName = parameter?.childForFieldName('name')?.text;
    if (!parameterName) return undefined;
    if (node.type === 'parameter_name') return documented({ kind: 'parameter', section, name: parameterName });
    const key = parameterName.toLowerCase();
    const isText = node.type === 'word' || node.type === 'string_content';
    if (!isText) return undefined;
    const own = key === 'name' && (section in NAME_PARAMETERS || section === 'issigkeys');
    const namespace = own ? (section as Namespace) : NAME_PARAMETERS[key];
    if (CODE_PARAMETERS.has(key) && node.type === 'word') return named('code', node.text, { kind: 'function', name: node.text });
    // A string can hold several names.
    return this.#word(script, position, (word, wordRange) => {
      if (namespace) return /^(and|or|not)$/i.test(word) ? undefined : { ...named(namespace, word), range: wordRange };
      const found = documented({ kind: 'parameterValue', section, parameter: parameterName, name: word });
      return found && { ...found, range: wordRange };
    });
  }

  #constant(
    node: Node, constant: Node,
    documented: (target: Target) => Resolution | undefined,
    named: (namespace: Namespace, name: string, ...targets: Target[]) => Resolution,
  ): Resolution | undefined {
    const parts = childrenOf(constant);
    const name = parts.find((c) => c.type === 'constant_name');
    const argument = parts.find((c) => c.type === 'constant_argument');
    if (argument && node.id === argument.id) {
      // {cm:Name,Arguments}
      const first = /^\w*/.exec(node.text)![0];
      const range = { ...rangeOf(node), end: { line: node.startPosition.row, character: node.startPosition.column + first.length } };
      if (/^cm$/i.test(name?.text ?? '')) return { ...named('messages', first, { kind: 'message', name: first }), range };
      if (/^code$/i.test(name?.text ?? '')) return { ...named('code', first, { kind: 'function', name: first }), range };
    }
    if (!name || node.type !== 'constant_name') return undefined;
    return documented({ kind: 'constant', name: name.text.startsWith('%') ? '%' : name.text });
  }

  #code(
    script: OpenScript, node: Node, position: Position,
    named: (namespace: Namespace, name: string, ...targets: Target[]) => Resolution,
    documented: (target: Target) => Resolution | undefined,
  ): Resolution | undefined {
    const name = node.text;
    if (node.type !== 'identifier') {
      // <event('InitializeWizard')>
      return ancestor(node, 'attribute') && node.type === 'string_content' ? documented({ kind: 'event', name }) : undefined;
    }
    const member = node.parent?.type === 'member_expression' && node.parent.childForFieldName('member')?.id === node.id
      ? node.parent : undefined;
    if (member) {
      const object = member.childForFieldName('object')?.text ?? '';
      const found = this.#types.members(script, position, object).find((m) => m.name.toLowerCase() === name.toLowerCase());
      if (!found) return undefined;
      return found.symbol
        ? { range: rangeOf(node), symbols: [{ ...found.symbol, declaration: found.declaration }] }
        : documented({ kind: 'member', owner: found.owner, name });
    }
    const resolution = named('code', name,
      { kind: 'function', name }, { kind: 'pascalVariable', name }, { kind: 'pascalConstant', name }, { kind: 'pascalType', name });
    // The documentation of an event function shows on the function that handles it.
    const isEvent = node.parent?.type === 'routine' && this.#reference.events.has(name);
    return isEvent ? { ...resolution, target: { kind: 'event', name } } : resolution;
  }

  #word(script: OpenScript, position: Position, use: (word: string, range: Range) => Resolution | undefined): Resolution | undefined {
    const line = script.document.getText({ start: { line: position.line, character: 0 }, end: { line: position.line + 1, character: 0 } });
    for (const match of line.matchAll(/[\w\\/]+/g)) {
      const end = match.index + match[0].length;
      if (match.index <= position.character && position.character <= end) {
        return use(match[0], { start: { line: position.line, character: match.index }, end: { line: position.line, character: end } });
      }
    }
    return undefined;
  }
}

/** Whether a flag or other fixed value exists. Undefined if the parameter has no fixed values. */
export function isKnownValue(reference: Reference, section: string, parameter: string, value: string): boolean | undefined {
  const values = findParameter(reference, section, parameter)?.values;
  return values?.some((v) => v.name.toLowerCase() === value.toLowerCase());
}
