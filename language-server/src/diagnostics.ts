import { type Diagnostic, DiagnosticSeverity, DiagnosticTag } from 'vscode-languageserver';
import type { Node } from 'web-tree-sitter';
import type { Reference } from './data.ts';
import { findParameter } from './describe.ts';
import { isKnownValue, NAME_PARAMETERS } from './resolve.ts';
import type { Namespace } from './symbols.ts';
import { ancestor, childrenOf, rangeOf, sectionNameOf, walk } from './syntax.ts';
import type { OpenScript } from './workspace.ts';

const BOOLEAN = /^(yes|no|true|false|1|0)$/i;
const SOURCE = 'Inno Setup';

/** Finds the closest name, to suggest it for a misspelled one. */
export function closest(name: string, candidates: Iterable<string>): string | undefined {
  const wanted = name.toLowerCase();
  const limit = Math.min(3, Math.floor(wanted.length / 3));
  let best: string | undefined;
  let bestDistance = limit + 1;
  for (const candidate of candidates) {
    if (Math.abs(candidate.length - name.length) > limit) continue;
    const distance = editDistance(wanted, candidate.toLowerCase());
    if (distance < bestDistance) [best, bestDistance] = [candidate, distance];
  }
  return best;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost));
    }
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * Finds mistakes that the compiler would reject. Where the preprocessor or another file could
 * change the meaning, it says nothing: a missed mistake is better than a wrong warning.
 */
export function diagnose(reference: Reference, script: OpenScript): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const root = script.tree.rootNode;

  const report = (node: Node, message: string, severity: DiagnosticSeverity = DiagnosticSeverity.Warning, tags?: DiagnosticTag[]): void => {
    diagnostics.push({ range: rangeOf(node), message, severity, source: SOURCE, ...(tags && { tags }) });
  };
  const unknown = (node: Node, what: string, name: string, candidates: Iterable<string>): void => {
    const suggestion = closest(name, candidates);
    report(node, suggestion
      ? `Unknown ${what} "${name}". Did you mean "${suggestion}"?`
      : `Unknown ${what} "${name}" (checked against Inno Setup ${reference.version}).`);
  };
  const namesOf = (items: Iterable<{ name: string }>): string[] => [...items].map((item) => item.name);

  const declared = declaredNames(script);

  walk(root, (node) => {
    switch (node.type) {
      case 'section_name': {
        const name = node.text.trim();
        // Sections that start with an underscore belong to other tools.
        if (!name.startsWith('_') && !name.includes('{#') && !reference.sections.has(name.replace(/^\//, ''))) {
          unknown(node, 'section', name, namesOf(reference.sections.values()));
        }
        return false;
      }
      case 'setting':
        checkSetting(node);
        return true;
      case 'entry':
        checkEntry(node);
        return true;
      case 'constant':
        checkConstant(node);
        return true;
      default:
        return true;
    }
  });
  return diagnostics;

  function checkSetting(node: Node): void {
    const section = sectionNameOf(node);
    const directives = reference.directives(section);
    const key = node.childForFieldName('key');
    if (!directives || !key || key.text.includes('{#')) return;
    const name = key.text.trim().replace(/^\w+\./, '');
    const directive = directives.get(name);
    if (!directive) {
      unknown(key, `[${reference.sections.get(section)!.name}] directive`, name, namesOf(directives.values()));
      return;
    }
    if (directive.obsolete) {
      report(key, `${directive.name} is obsolete and has no effect.`, DiagnosticSeverity.Hint, [DiagnosticTag.Deprecated]);
      return;
    }
    const value = node.childForFieldName('value');
    const text = value?.text.trim();
    if (directive.isBoolean && value && text && !text.includes('{') && !BOOLEAN.test(text)) {
      report(value, `${directive.name} must be yes or no.`);
    }
  }

  function checkEntry(node: Node): void {
    const section = reference.sections.get(sectionNameOf(node));
    // Emitted text can hold whole parameters, and a syntax error can hide one.
    if (!section?.parameters || node.hasError) return;
    const hasEmit = childrenOf(node).some((c) => c.type !== 'parameter' && c.type !== 'comment') || /\{#/.test(node.text);
    const seen = new Set<string>();
    for (const parameter of childrenOf(node).filter((c) => c.type === 'parameter')) {
      const nameNode = parameter.childForFieldName('name');
      if (!nameNode || nameNode.text.includes('{#')) continue;
      const name = nameNode.text.trim();
      const key = name.toLowerCase();
      if (!findParameter(reference, section.name, name)) {
        unknown(nameNode, `[${section.name}] parameter`, name, namesOf(section.parameters));
        continue;
      }
      if (seen.has(key)) report(nameNode, `The parameter ${name} is already set for this entry.`);
      seen.add(key);
      const value = parameter.childForFieldName('value');
      if (value && !value.text.includes('{#')) checkValue(section.name, name, value);
    }
    if (hasEmit) return;
    const missing = section.parameters.filter((p) => p.required && !seen.has(p.name.toLowerCase()));
    if (missing.length > 0) {
      const names = missing.map((p) => p.name).join(' and ');
      report(childrenOf(node)[0] ?? node, `This [${section.name}] entry needs ${names}.`);
    }
  }

  function checkValue(section: string, parameter: string, value: Node): void {
    const key = parameter.toLowerCase();
    const words = textWords(value);
    if (key === 'flags' || key === 'attribs') {
      for (const { node, word } of words) {
        if (isKnownValue(reference, section, parameter, word) === false) {
          unknown(node, `[${section}] ${key === 'flags' ? 'flag' : 'attribute'}`, word,
            namesOf(findParameter(reference, section, parameter)?.values ?? []));
        }
      }
      return;
    }
    const namespace = NAME_PARAMETERS[key];
    const names = namespace && declared.get(namespace);
    if (!names) return;
    for (const { node, word } of words) {
      if (!/^(and|or|not)$/i.test(word) && !names.has(word.toLowerCase())) {
        unknown(node, NAME_LABELS[namespace] ?? 'name', word, names.values());
      }
    }
  }

  function checkConstant(node: Node): void {
    const parameter = ancestor(node, 'parameter');
    const nameNode = childrenOf(node).find((c) => c.type === 'constant_name');
    if (!nameNode || nameNode.text.startsWith('%') || nameNode.text === '\\') return;
    const constant = reference.constants.get(nameNode.text);
    if (constant?.replacement) {
      report(nameNode, `The constant {${constant.name}} is now called {${constant.replacement}}.`,
        DiagnosticSeverity.Hint, [DiagnosticTag.Deprecated]);
      return;
    }
    // {olddata} and {break} only exist in registry values. Outside entries, braces can be plain text.
    if (constant || !parameter || /^(olddata|break)$/i.test(nameNode.text)) return;
    const name = parameter.childForFieldName('name')?.text.toLowerCase() ?? '';
    if (!PATH_PARAMETERS.has(name)) return;
    unknown(nameNode, 'constant', nameNode.text, namesOf(reference.constants.values()));
  }
}

const NAME_LABELS: Partial<Record<Namespace, string>> = {
  components: 'component', tasks: 'task', types: 'setup type', languages: 'language', issigkeys: 'signature key',
};

/** Parameters that always expand constants. */
const PATH_PARAMETERS = new Set(['destdir', 'filename', 'workingdir', 'iconfilename']);

function textWords(value: Node): { node: Node; word: string }[] {
  const words: { node: Node; word: string }[] = [];
  walk(value, (node) => {
    if (node.type === 'word') words.push({ node, word: node.text });
    // One word in quotes. Several words would need ranges of their own.
    if (node.type === 'string_content' && /^\S+$/.test(node.text)) words.push({ node, word: node.text });
    return node.type !== 'constant';
  });
  return words;
}

/**
 * The names that the script declares for each kind of entry, for the kinds where all of them are
 * known. A file without [Setup] is a part of a script, so names can be declared elsewhere.
 */
function declaredNames(script: OpenScript): Map<Namespace, Map<string, string>> {
  const result = new Map<Namespace, Map<string, string>>();
  const root = script.tree.rootNode;
  let isWhole = false;
  let isPlain = true;
  walk(root, (node) => {
    if (node.type === 'section_name' && node.text.toLowerCase() === 'setup') isWhole = true;
    if (node.type === 'preproc_directive' && /^\s*#\s*(?!define|undef|if|elif|else|endif|pragma|error)[a-z]*/i.test(node.text)) isPlain = false;
    if (node.type === 'parameter' && /^\s*name\s*:.*\{#/is.test(node.text)) isPlain = false;
    if (node.type === 'entry' && node.hasError) isPlain = false;
    return node.type !== 'code_section';
  });
  if (!isWhole || !isPlain) return result;
  for (const namespace of ['components', 'tasks', 'types', 'languages', 'issigkeys'] as const) {
    const names = script.symbols.filter((s) => s.namespace === namespace).map((s) => s.name);
    result.set(namespace, new Map(names.map((name) => [name.toLowerCase(), name])));
  }
  // Without a [Languages] or [Types] section, Inno Setup supplies its own.
  for (const namespace of ['languages', 'types'] as const) {
    if (result.get(namespace)?.size === 0) result.delete(namespace);
  }
  return result;
}
