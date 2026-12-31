# InnoSupport

Editor support for Inno Setup script files (`.iss` and `.isl`).

An Inno Setup script holds three languages: sections made of settings and entries, Pascal Script in `[Code]`, and preprocessor directives such as `#define` and `{#MyAppName}`. One Tree-sitter grammar in this repository parses all three. The Zed extension is built on it, and other editors that use Tree-sitter can share the same grammar.

| Component | Language | What it is |
|---|---|---|
| `tree-sitter-innosetup/` | JavaScript, C | The grammar and its hand-written scanner |
| `zed/` | TOML, Tree-sitter queries | The Zed extension |

The Zed extension provides syntax highlighting, the outline, bracket matching and auto-closing, indentation, comment toggling and Vim text objects. Comment toggling uses `;` in sections and `//` in `[Code]`. There is no completion or error checking, which would need a language server.

## Requirements

- Zed, and Git on the `PATH`. Zed downloads its own C compiler to build the grammar.
- To change the grammar: Node.js, `pnpm` and a C compiler.

## Install in Zed for development

Zed builds the grammar from a Git commit, so uncommitted grammar changes are not used. `zed/extension.toml` names that commit in `rev`.

1. Commit `tree-sitter-innosetup/`.
2. Put the full hash printed by `git rev-parse HEAD` in `rev` in `zed/extension.toml`. Check that `repository` in the `[grammars.innosetup]` table is the path of your clone.
3. In Zed, run `zed: install dev extension` from the command palette and choose the `zed` folder.
4. Open `examples/sample.iss`.

If the installation fails, run `zed: open log` to see why. After changing a file in `zed/languages/`, rebuild the extension from the Extensions page. After changing the grammar, commit it, update `rev`, and rebuild.

## Work on the grammar

```bash
cd tree-sitter-innosetup
pnpm install
pnpm run generate
pnpm test
```

`pnpm run generate` writes `src/parser.c` from `grammar.js`. Commit both, because Zed compiles the generated file. The order of `externals` in `grammar.js` must match `enum TokenType` in `src/scanner.c`.

## Testing

`pnpm test` runs the cases in `tree-sitter-innosetup/test/corpus/`. To check a real script, run `pnpm exec tree-sitter parse -q path/to/script.iss`, which prints the file only if it has syntax errors.

Known gaps:

- `#pragma inlinestart`, `#pragma inlineend` and `#pragma spansymbol` do not change how the rest of the file is parsed.
- Preprocessor strings are read in Pascal style, so `\"` does not escape a quote after `#pragma parseroption -p-`.
- Real numbers without decimals after the point, such as `1.`, are reported as errors.

## Project layout

```
examples/sample.iss            Script for trying an editor extension
tree-sitter-innosetup/
  grammar.js                   Grammar rules
  src/scanner.c                Tokens that depend on the line or section
  src/parser.c                 Generated from grammar.js
  test/corpus/                 Grammar tests
zed/
  extension.toml               Extension manifest and grammar revision
  languages/innosetup/         Editor settings and queries
```
