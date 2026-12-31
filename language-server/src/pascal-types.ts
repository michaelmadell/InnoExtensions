import type { Position } from 'vscode-languageserver';
import type { Reference } from './data.ts';
import type { ScriptSymbol } from './symbols.ts';
import type { Script, Workspace } from './workspace.ts';

interface Step { name: string; isCall: boolean; isIndexed: boolean }

/** Splits Foo(1).Bar[2] into its steps. Returns undefined for anything else. */
function parseSteps(expression: string): Step[] | undefined {
  const steps: Step[] = [];
  let i = 0;
  const skipSpace = (): void => { while (/\s/.test(expression[i] ?? '')) i++; };
  while (i < expression.length) {
    skipSpace();
    const name = /^\w+/.exec(expression.slice(i))?.[0];
    if (!name) return undefined;
    i += name.length;
    const step: Step = { name, isCall: false, isIndexed: false };
    for (skipSpace(); expression[i] === '(' || expression[i] === '['; skipSpace()) {
      if (expression[i] === '(') step.isCall = true;
      else step.isIndexed = true;
      let depth = 0;
      let inString = false;
      for (; i < expression.length; i++) {
        const char = expression[i]!;
        if (char === "'") inString = !inString;
        if (inString) continue;
        if ('(['.includes(char)) depth++;
        if (')]'.includes(char) && --depth === 0) { i++; break; }
      }
    }
    steps.push(step);
    if (i >= expression.length) return steps;
    if (expression[i] !== '.') return undefined;
    i++;
  }
  return undefined;
}

/** The type at the end of a declaration: a property, a function or a field. */
export function declaredType(declaration: string): string | undefined {
  const withoutBrackets = declaration.replace(/\[[^\]]*\]|\([^)]*\)/g, '');
  return /^[^:]*:\s*([^;=]+)/.exec(withoutBrackets)?.[1]?.trim();
}

export interface ResolvedMember { name: string; declaration: string; owner: string; symbol?: ScriptSymbol }

/** Works out the types of simple expressions, enough to list and describe members. */
export class TypeResolver {
  readonly #reference: Reference;
  readonly #workspace: Workspace;

  constructor(reference: Reference, workspace: Workspace) {
    this.#reference = reference;
    this.#workspace = workspace;
  }

  members(script: Script, position: Position, object: string): ResolvedMember[] {
    const type = this.typeOf(script, position, object);
    return type ? this.#membersOf(script, position, type) : [];
  }

  #membersOf(script: Script, position: Position, type: string, depth = 0): ResolvedMember[] {
    const [symbol] = this.#workspace.find(script, position, 'code', type).filter((s) => s.type === 'type');
    if (symbol?.fields) {
      return symbol.fields.map((f) => ({ name: f.name, declaration: f.declaration, owner: symbol.name, symbol }));
    }
    if (symbol?.valueType && depth < 5) return this.#membersOf(script, position, symbol.valueType, depth + 1);
    return this.#reference.members(type).map(({ member, owner }) => ({ name: member.name, declaration: member.declaration, owner }));
  }

  typeOf(script: Script, position: Position, expression: string): string | undefined {
    const cast = /^\(.*\bas\s+(\w+)\s*\)$/is.exec(expression);
    if (cast) return cast[1];
    const steps = parseSteps(expression);
    const [first, ...rest] = steps ?? [];
    if (!first) return undefined;
    let type = this.#typeOfName(script, position, first);
    for (const step of rest) {
      if (!type) return undefined;
      const member = this.#membersOf(script, position, type).find((m) => m.name.toLowerCase() === step.name.toLowerCase());
      type = member && declaredType(member.declaration);
      if (step.isIndexed) type = elementType(type);
    }
    return type;
  }

  #typeOfName(script: Script, position: Position, { name, isCall, isIndexed }: Step): string | undefined {
    const [symbol] = this.#workspace.find(script, position, 'code', name);
    if (symbol) {
      if (symbol.type === 'type') return isCall ? symbol.name : undefined;
      return isIndexed ? elementType(symbol.valueType) : symbol.valueType;
    }
    if (isCall && this.#reference.types.has(name)) return name;
    const routine = this.#reference.functions.get(name);
    if (routine) return declaredType(routine.prototype);
    return this.#reference.pascalVariables.get(name)?.detail;
  }
}

function elementType(type: string | undefined): string | undefined {
  return type && (/^array\b.*?\bof\s+(.+)$/is.exec(type)?.[1] ?? type);
}
