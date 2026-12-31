import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Token, tokenize } from "./tokenize";

/** The only token with this text, blanks around it aside. */
function find(tokens: Token[], text: string): Token {
  const found = tokens.filter((token) => token.text.trim() === text);
  if (found.length !== 1) {
    const all = tokens.map((token) => JSON.stringify(token.text)).join(" ");
    throw new Error(`${found.length} tokens are ${JSON.stringify(text)} in: ${all}`);
  }
  return found[0] as Token;
}

/** Checks that each piece of text has a scope that starts with the given one. */
function expectScopes(script: string, expected: Record<string, string>): void {
  const tokens = tokenize(script);
  for (const [text, scope] of Object.entries(expected)) {
    const { scopes } = find(tokens, text);
    expect(scopes.some((s) => s.startsWith(scope)), `${text}: ${scopes.join(" ")}`).toBe(true);
  }
}

function hasScope(script: string, text: string, scope: string): boolean {
  return find(tokenize(script), text).scopes.some((s) => s.startsWith(scope));
}

describe("sections", () => {
  it("colours settings and their values", () => {
    expectScopes("[Setup]\n; note\nAppName=My App\nSolidCompression=yes\nDiskSpanning = no \nLZMANumFastBytes=273", {
      Setup: "entity.name.section",
      "note": "comment.line",
      AppName: "support.type.property-name",
      "My App": "string.unquoted",
      yes: "constant.language.boolean",
      no: "constant.language.boolean",
      "273": "constant.numeric",
    });
  });

  it("colours parameters, flags, constants and conditions", () => {
    expectScopes(
      '[Files]\nSource: "bin\\*.exe"; DestDir: {app}\\x; Flags: ignoreversion; Tasks: main and not extra; Check: IsOk(\'10.0\')',
      {
        Source: "support.type.property-name",
        "bin\\*.exe": "string.quoted.double",
        app: "variable.language.constant",
        "\\x": "string.unquoted",
        ignoreversion: "constant.language",
        main: "variable.other.constant",
        and: "keyword.operator.wordlike",
        IsOk: "entity.name.function",
        "10.0": "string.quoted.single",
      },
    );
  });

  it("does not take a drive letter for a parameter", () => {
    expect(hasScope("[Files]\nSource: C:\\x; Flags: a", "C:\\x", "string.unquoted")).toBe(true);
  });

  it("reads constants with arguments, and leaves other braces alone", () => {
    expectScopes("[Setup]\nA={code:GetDir|{pf}} {cm:Name,x}\nAppId={{6E6A}\nB={not closed", {
      code: "variable.language.constant",
      GetDir: "entity.name.function",
      pf: "variable.language.constant",
      cm: "variable.language.constant",
      "{{": "constant.character.escape",
      "not closed": "string.unquoted",
    });
  });

  it("continues a line that ends with a backslash", () => {
    const script = '[Files]\nSource: "a"; \\\n  Flags: one \\\n  two\nSource: "b"';
    expectScopes(script, { Flags: "support.type.property-name", two: "constant.language" });
  });

  it("continues a value and a string over lines, but not after a plain path", () => {
    expect(hasScope("[Setup]\nA=b \\\n  c=d", "c=d", "string.unquoted")).toBe(true);
    expect(hasScope("[Setup]\nA=b\\\nC=d", "C", "support.type.property-name")).toBe(true);
  });

  it("marks %1 and %n only in messages", () => {
    expect(hasScope("[Messages]\nA=x%ny", "%n", "constant.character.escape")).toBe(true);
    expect(hasScope("[Setup]\nA=x%ny", "x%ny", "string.unquoted")).toBe(true);
  });

  it("closes an unterminated string at the end of the line", () => {
    expect(hasScope('[Run]\nFilename: "abc\nFlags: x', "Flags", "support.type")).toBe(true);
  });
});

describe("preprocessor", () => {
  it("colours defines, macros and trailing comments", () => {
    expectScopes('#define MyApp "My; App" ; trailing\n#define Add(int A) A + Str(1)', {
      MyApp: "variable.other.constant",
      "My; App": "string.quoted.double",
      trailing: "comment.line",
      Add: "entity.name.function.preprocessor",
      int: "support.type",
      Str: "entity.name.function",
    });
  });

  it("does not start a comment at a semicolon in brackets", () => {
    expect(hasScope("#for {i = 0; i < 3; i++} Foo", "Foo", "variable.other")).toBe(true);
  });

  it("reads inline expressions in strings, with braces in their own strings", () => {
    const script = '[Setup]\nA={#MyApp} v{#Str("}")} end';
    expectScopes(script, { MyApp: "variable.other", Str: "entity.name.function" });
    expect(hasScope(script, "end", "string.unquoted")).toBe(true);
    expect(hasScope(script, "end", "meta.embedded")).toBe(false);
  });

  it("works inside constants", () => {
    const script = "[Run]\nFilename: \"{cm:Launch,{#StringChange(MyApp, '&', '&&')}}\"; Flags: nowait";
    expectScopes(script, {
      cm: "variable.language.constant",
      StringChange: "entity.name.function",
      nowait: "constant.language",
    });
  });

  it("works in every place a line can start", () => {
    expectScopes("#ifdef A\n[Setup]\n  # include <x.iss>\n[Code]\n#endif", {
      ifdef: "keyword.control.directive",
      "<x.iss>": "string.quoted.other",
      endif: "keyword.control.directive",
    });
  });
});

describe("[Code]", () => {
  it("colours routines, types, strings and characters", () => {
    expectScopes(
      "[Code]\nfunction IsOk(const A: String): Boolean;\nvar\n  L: TNewLabel;\nbegin\n  Log('It''s {app}' + #13#10);\nend;",
      {
        IsOk: "entity.name.function",
        String: "support.type",
        TNewLabel: "entity.name.type",
        begin: "keyword.control",
        Log: "entity.name.function",
        "''": "constant.character.escape",
        app: "variable.language.constant",
        "#13": "constant.character.escape",
        "#10": "constant.character.escape",
      },
    );
  });

  it("tells comments from inline expressions", () => {
    expectScopes("[Code]\n{ one\n  two }\n(* three *)\n// four\nx := {#Five};", {
      one: "comment.block",
      two: "comment.block",
      three: "comment.block",
      four: "comment.line",
      Five: "variable.other.ispp",
    });
  });

  it("keeps #13 at the start of a line a character", () => {
    expect(hasScope("[Code]\nx := 'a' +\n  #13;", "#13", "constant.character.escape")).toBe(true);
  });

  it("is marked as embedded Pascal until the next section", () => {
    const script = "[Code]\nx := y\n  [Index];\n[Files]\nSource: z";
    const embedded = "meta.embedded.block.pascalscript.innosetup";
    expect(hasScope(script, "Index", embedded)).toBe(true);
    expect(hasScope(script, "Source", embedded)).toBe(false);
    expectScopes(script, { Files: "entity.name.section", Source: "support.type.property-name" });
  });
});

it("recognises every section and routine of the sample script", () => {
  const script = readFileSync(new URL("../../examples/sample.iss", import.meta.url), "utf8");
  const tokens = tokenize(script);
  const named = (scope: string) =>
    tokens.filter((token) => token.scopes.includes(scope)).map((token) => token.text);

  expect(named("entity.name.section.innosetup")).toEqual(
    [...script.matchAll(/^\[(\w+)\]/gm)].map((match) => match[1]),
  );
  expect(named("entity.name.function.pascalscript.innosetup")).toEqual(
    expect.arrayContaining(
      [...script.matchAll(/^(?:function|procedure) (\w+)/gm)].map((match) => match[1]),
    ),
  );
});
