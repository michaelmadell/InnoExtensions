/** Shape of data/innosetup.json, which scripts/generate-data.ts writes. All docs are Markdown. */

export interface Documented {
  name: string;
  doc?: string;
  /** Topic in the online help. */
  topic?: string;
}

export interface Parameter extends Documented {
  required?: boolean;
  /** Fixed values such as flags. */
  values?: Documented[];
}

export interface Section extends Documented {
  kind: 'settings' | 'entries' | 'messages' | 'code';
  parameters?: Parameter[];
}

export interface Directive extends Documented {
  /** The values that the help lists, as Markdown. */
  valid?: string;
  default?: string;
  values?: string[];
  /** Only yes and no (or their other spellings) are accepted. */
  isBoolean?: boolean;
  obsolete?: boolean;
}

export interface Constant extends Documented {
  /** The full form, such as {ini:Filename,Section,Key|DefaultValue}. */
  form: string;
  /** Set on old names: the name to use instead. */
  replacement?: string;
}

export interface Routine extends Documented {
  prototype: string;
}

export interface Member {
  name: string;
  kind: 'property' | 'method';
  declaration: string;
}

export interface PascalType {
  name: string;
  declaration: string;
  parent?: string;
  members?: Member[];
  /** Names of an enumeration. */
  values?: string[];
}

export interface NamedValue {
  name: string;
  /** Type, value or group, shown next to the name. */
  detail: string;
}

export interface InnoSetupData {
  /** Copyright notice for the documentation, for when this file is read on its own. */
  notice: string;
  version: string;
  commit: string;
  sections: Section[];
  setupDirectives: Directive[];
  langOptions: Directive[];
  constants: Constant[];
  messages: NamedValue[];
  customMessages: NamedValue[];
  events: Routine[];
  functions: Routine[];
  types: PascalType[];
  /** Global objects, with their class in detail. */
  pascalVariables: NamedValue[];
  pascalConstants: NamedValue[];
  architectures: Documented[];
  preprocessor: {
    directives: Documented[];
    functions: Routine[];
    variables: Documented[];
    constants: NamedValue[];
  };
}
