import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import oniguruma from "vscode-oniguruma";
import textmate from "vscode-textmate";

export interface Token {
  line: number;
  text: string;
  scopes: string[];
}

const require = createRequire(import.meta.url);
const grammarPath = new URL("../syntaxes/innosetup.tmLanguage.json", import.meta.url);

async function loadGrammar(): Promise<textmate.IGrammar> {
  const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
  await oniguruma.loadWASM(wasm);
  const registry = new textmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
      createOnigString: (text) => new oniguruma.OnigString(text),
    }),
    loadGrammar: async () =>
      textmate.parseRawGrammar(readFileSync(grammarPath, "utf8"), "innosetup.tmLanguage.json"),
  });
  const grammar = await registry.loadGrammar("source.innosetup");
  if (!grammar) throw new Error("The grammar did not load");
  return grammar;
}

const grammar = await loadGrammar();

/** Splits a script into tokens the way the editor does. */
export function tokenize(script: string): Token[] {
  let state = textmate.INITIAL;
  return script.split(/\r?\n/).flatMap((text, line) => {
    const result = grammar.tokenizeLine(text, state);
    state = result.ruleStack;
    return result.tokens.map((token) => ({
      line,
      text: text.slice(token.startIndex, token.endIndex),
      scopes: token.scopes.flatMap((scope) => scope.split(" ")),
    }));
  });
}
