import type { Reference } from './data.ts';
import type { Documented } from './data-types.ts';
import type { ScriptSymbol } from './symbols.ts';

/** Something from Inno Setup itself that has documentation. */
export type Target =
  | { kind: 'section' | 'constant' | 'message' | 'function' | 'event' | 'pascalType' | 'pascalVariable' | 'pascalConstant'
    | 'preprocessorDirective' | 'preprocessorFunction' | 'preprocessorVariable' | 'preprocessorConstant' | 'architecture';
  name: string }
  | { kind: 'directive' | 'parameter'; section: string; name: string }
  | { kind: 'parameterValue'; section: string; parameter: string; name: string }
  | { kind: 'member'; owner: string; name: string };

const fence = (code: string): string => `\`\`\`iss\n${code}\n\`\`\``;
const join = (...parts: (string | undefined | false)[]): string => parts.filter(Boolean).join('\n\n');

export const helpLink = (topic: string): string => `https://jrsoftware.org/ishelp/index.php?topic=${topic}`;
const more = (item: Documented | undefined): string | undefined =>
  item?.topic && `[Inno Setup help](${helpLink(item.topic)})`;

const code = (text: string): string => `\`${text}\``;

/** The documentation of a target as Markdown, or undefined if there is no such name. */
export function describe(reference: Reference, target: Target): string | undefined {
  switch (target.kind) {
    case 'section': {
      const section = reference.sections.get(target.name);
      return section && join(`**\\[${section.name}\\]** section`, section.doc, more(section));
    }
    case 'directive': {
      const directive = reference.directives(target.section)?.get(target.name);
      if (!directive) return undefined;
      return join(
        `**${directive.name}**`,
        directive.obsolete && '*Obsolete. It no longer has an effect.*',
        directive.valid && `Valid values: ${directive.valid}`,
        directive.default && `Default: ${directive.default}`,
        directive.doc,
        more(directive),
      );
    }
    case 'parameter': {
      const parameter = findParameter(reference, target.section, target.name);
      return parameter && join(`**${parameter.name}** parameter${parameter.required ? ' (required)' : ''}`, parameter.doc, more(parameter));
    }
    case 'parameterValue': {
      const parameter = findParameter(reference, target.section, target.parameter);
      const value = parameter?.values?.find((v) => v.name.toLowerCase() === target.name.toLowerCase());
      return value && join(`**${value.name}**`, value.doc, value.doc && more(parameter));
    }
    case 'constant': {
      const constant = reference.constants.get(target.name);
      return constant && join(`**${code(constant.form)}**`, constant.doc, more(constant));
    }
    case 'message': {
      const message = reference.messages.get(target.name) ?? reference.customMessages.get(target.name);
      return message && join(`**${message.name}**`, 'Default text:', fence(message.detail.replaceAll('%n', '%n\n').trimEnd()));
    }
    case 'function':
    case 'event': {
      const routine = (target.kind === 'function' ? reference.functions : reference.events).get(target.name);
      return routine && join(fence(routine.prototype), routine.doc, more(routine));
    }
    case 'pascalType': {
      const type = reference.types.get(target.name);
      if (!type) return undefined;
      return join(
        fence(type.declaration),
        type.members !== undefined && type.parent !== undefined && `${reference.members(type.name).length} members, including inherited ones.`,
        `[Inno Setup help](${helpLink('scriptclasses')})`,
      );
    }
    case 'pascalVariable': {
      const variable = reference.pascalVariables.get(target.name);
      return variable && fence(`${variable.name}: ${variable.detail}`);
    }
    case 'pascalConstant': {
      const constant = reference.pascalConstants.get(target.name);
      if (!constant) return undefined;
      const message = /^msg/i.test(constant.name) ? describe(reference, { kind: 'message', name: constant.name.slice(3) }) : undefined;
      return join(fence(`${constant.name}: ${constant.detail}`), message);
    }
    case 'member': {
      const member = reference.members(target.owner).find(({ member: m }) => m.name.toLowerCase() === target.name.toLowerCase());
      return member && join(fence(member.member.declaration), `Member of ${code(member.owner)}`);
    }
    case 'preprocessorDirective': {
      const directive = reference.preprocessorDirectives.get(target.name);
      return directive && join(`**#${directive.name}**`, directive.doc, more(directive));
    }
    case 'preprocessorFunction': {
      const routine = reference.preprocessorFunctions.get(target.name);
      return routine && join(fence(routine.prototype), routine.doc, more(routine));
    }
    case 'preprocessorVariable': {
      const variable = reference.preprocessorVariables.get(target.name);
      return variable && join(`**${code(variable.name)}**`, variable.doc, more(variable));
    }
    case 'preprocessorConstant': {
      const constant = reference.preprocessorConstants.get(target.name);
      return constant && fence(`#define ${constant.name} ${constant.detail}`);
    }
    case 'architecture': {
      const architecture = reference.architectures.get(target.name);
      return architecture && join(`**${architecture.name}**`, architecture.doc, more(architecture));
    }
  }
}

export function findParameter(reference: Reference, section: string, name: string) {
  const key = name.toLowerCase();
  return reference.sections.get(section)?.parameters?.find((p) => p.name.toLowerCase() === key);
}

const MAX_DECLARATION = 400;

export function describeSymbol(symbol: ScriptSymbol): string {
  const { declaration } = symbol;
  const shown = declaration.length > MAX_DECLARATION ? `${declaration.slice(0, MAX_DECLARATION)}...` : declaration;
  // The comment is plain text, so that its characters are not read as Markdown.
  const comment = symbol.comment?.replace(/[\\`*_[\]<>#|]/g, (c) => `\\${c}`).replaceAll('\n', '  \n');
  return join(fence(shown), comment);
}
