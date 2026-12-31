import type {
  Constant, Directive, Documented, InnoSetupData, Member, NamedValue, PascalType, Routine, Section,
} from './data-types.ts';

/** Names in Inno Setup are not case sensitive, so every lookup goes through this. */
export class NameMap<T extends { name: string }> {
  readonly #items = new Map<string, T>();

  constructor(items: Iterable<T> = []) {
    for (const item of items) this.#items.set(item.name.toLowerCase(), item);
  }

  get(name: string): T | undefined {
    return this.#items.get(name.toLowerCase());
  }

  has(name: string): boolean {
    return this.#items.has(name.toLowerCase());
  }

  values(): T[] {
    return [...this.#items.values()];
  }
}

/** The generated documentation, indexed by name. */
export class Reference {
  readonly version: string;
  readonly sections: NameMap<Section>;
  readonly setupDirectives: NameMap<Directive>;
  readonly langOptions: NameMap<Directive>;
  readonly constants: NameMap<Constant>;
  readonly messages: NameMap<NamedValue>;
  readonly customMessages: NameMap<NamedValue>;
  readonly events: NameMap<Routine>;
  readonly functions: NameMap<Routine>;
  readonly types: NameMap<PascalType>;
  readonly pascalVariables: NameMap<NamedValue>;
  readonly pascalConstants: NameMap<NamedValue>;
  readonly architectures: NameMap<Documented>;
  readonly preprocessorDirectives: NameMap<Documented>;
  readonly preprocessorFunctions: NameMap<Routine>;
  readonly preprocessorVariables: NameMap<Documented>;
  readonly preprocessorConstants: NameMap<NamedValue>;

  constructor(data: InnoSetupData) {
    this.version = data.version;
    this.sections = new NameMap(data.sections);
    this.setupDirectives = new NameMap(data.setupDirectives);
    this.langOptions = new NameMap(data.langOptions);
    this.constants = new NameMap(data.constants);
    this.messages = new NameMap(data.messages);
    this.customMessages = new NameMap(data.customMessages);
    this.events = new NameMap(data.events);
    this.functions = new NameMap(data.functions);
    this.types = new NameMap(data.types);
    this.pascalVariables = new NameMap(data.pascalVariables);
    this.pascalConstants = new NameMap(data.pascalConstants);
    this.architectures = new NameMap(data.architectures);
    this.preprocessorDirectives = new NameMap(data.preprocessor.directives);
    this.preprocessorFunctions = new NameMap(data.preprocessor.functions);
    this.preprocessorVariables = new NameMap(data.preprocessor.variables);
    this.preprocessorConstants = new NameMap(data.preprocessor.constants);
  }

  /** The directives of [Setup] or [LangOptions]. */
  directives(section: string): NameMap<Directive> | undefined {
    switch (section.toLowerCase()) {
      case 'setup': return this.setupDirectives;
      case 'langoptions': return this.langOptions;
      default: return undefined;
    }
  }

  /** The members of a class or record, with the inherited ones after its own. */
  members(typeName: string): { member: Member; owner: string }[] {
    const result: { member: Member; owner: string }[] = [];
    const seen = new Set<string>();
    let type = this.types.get(typeName);
    while (type) {
      for (const member of type.members ?? []) {
        const key = member.name.toLowerCase();
        if (!seen.has(key)) result.push({ member, owner: type.name });
        seen.add(key);
      }
      type = type.parent ? this.types.get(type.parent) : undefined;
    }
    return result;
  }
}
