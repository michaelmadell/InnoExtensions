// External scanner for the Inno Setup grammar.
//
// Inno Setup scripts are line based outside [Code] and free-form inside it, and
// the preprocessor works on lines everywhere. The scanner remembers where it is
// (see State) so that the right tokens are produced in each place, also while
// Tree-sitter recovers from a syntax error.

#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"

#include <string.h>

// The order must match `externals` in grammar.js.
enum TokenType {
  NEWLINE,
  DIRECTIVE_END,
  DIRECTIVE_HASH,
  COMMENT,
  LINE_CONTINUATION,
  SECTION_OPEN,
  CODE_SECTION_OPEN,
  SECTION_CLOSE_OPEN,
  SETTING_KEY,
  PARAMETER_NAME,
  RAW_TEXT,
  VALUE_TEXT,
  PLACEHOLDER,
  CONSTANT_OPEN,
  CONSTANT_TEXT,
  BRACE_ESCAPE,
  EMIT_OPEN,
  EMIT_CLOSE,
  DOUBLE_QUOTE_OPEN,
  SINGLE_QUOTE_OPEN,
  STRING_TEXT,
  QUOTE_ESCAPE,
  STRING_CLOSE,
  ERROR_SENTINEL,
};

typedef struct {
  char quote;         // The quote that opened the current string, or 0.
  bool in_code;       // Inside [Code].
  bool in_messages;   // Inside [Messages] or [CustomMessages], where %1 and %n are special.
  bool in_directive;  // Between the # of a directive and the end of its line.
  bool in_emit;       // Inside {#...}.
} State;

// A line may start with '[' in Pascal code, so only these names end [Code].
static const char *const SECTION_NAMES[] = {
    "code",      "components",    "custommessages", "dirs",
    "files",     "icons",         "ini",            "installdelete",
    "issigkeys", "langoptions",   "languages",      "messages",
    "registry",  "run",           "setup",          "tasks",
    "types",     "uninstalldelete", "uninstallrun",
};

#define MAX_SECTION_NAME 32

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }
static inline void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

static inline bool is_blank(int32_t c) { return c == ' ' || c == '\t' || c == '\f' || c == 0xFEFF; }
static inline bool is_letter(int32_t c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
static inline bool is_digit(int32_t c) { return c >= '0' && c <= '9'; }
static inline bool is_word(int32_t c) { return is_letter(c) || is_digit(c) || c == '_'; }

static inline bool at_line_end(TSLexer *lexer) {
  return lexer->lookahead == '\n' || lexer->lookahead == '\r' || lexer->eof(lexer);
}

static inline void advance_blanks(TSLexer *lexer) {
  while (is_blank(lexer->lookahead)) advance(lexer);
}

static inline bool accept(TSLexer *lexer, enum TokenType type) {
  lexer->result_symbol = type;
  return true;
}

// Advances over a line break, if there is one.
static void advance_newline(TSLexer *lexer) {
  if (lexer->lookahead == '\r') advance(lexer);
  if (lexer->lookahead == '\n') advance(lexer);
}

// Moves to the end of the line, or of the last line when lines are joined with
// " \". The caller's token ends there.
static void scan_to_line_end(TSLexer *lexer) {
  bool after_blank = false;
  while (!at_line_end(lexer)) {
    if (lexer->lookahead == '\\' && after_blank) {
      advance(lexer);
      after_blank = false;
      advance_blanks(lexer);
      if (at_line_end(lexer) && !lexer->eof(lexer)) advance_newline(lexer);
      continue;
    }
    after_blank = is_blank(lexer->lookahead);
    advance(lexer);
  }
  lexer->mark_end(lexer);
}

// Called after "{" of an inline {#...}. Moves past its closing brace.
static bool skip_emit(TSLexer *lexer) {
  while (!at_line_end(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (c == '}') return true;
    if (c == '"' || c == '\'') {
      while (!at_line_end(lexer) && lexer->lookahead != c) advance(lexer);
      if (!at_line_end(lexer)) advance(lexer);
    }
  }
  return false;
}

// Called after "{". Checks that a whole {constant} follows on this line, so that
// ordinary braces are left as text.
static bool looks_like_constant(TSLexer *lexer, char quote) {
  if (lexer->lookahead == '\\') {
    advance(lexer);
    return lexer->lookahead == '}';
  }
  if (lexer->lookahead == '%') advance(lexer);
  if (!is_letter(lexer->lookahead)) return false;
  while (is_word(lexer->lookahead)) advance(lexer);
  if (lexer->lookahead == '}') return true;
  if (lexer->lookahead != ':' && lexer->lookahead != '|') return false;

  unsigned depth = 1;
  while (!at_line_end(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (quote && c == quote) {
      if (lexer->lookahead != quote) return false;
      advance(lexer);
    } else if (c == '{') {
      if (lexer->lookahead == '#') {
        if (!skip_emit(lexer)) return false;
      } else if (lexer->lookahead == '{') {
        advance(lexer);
      } else {
        depth++;
      }
    } else if (c == '}' && --depth == 0) {
      return true;
    }
  }
  return false;
}

// At "{". Handles {#...}, {{ and {constant}. Sets *is_text when the brace is
// plain text, in which case it has been consumed.
static bool scan_brace(State *state, TSLexer *lexer, const bool *valid, bool *is_text) {
  *is_text = false;
  advance(lexer);
  if (lexer->lookahead == '#') {
    if (!valid[EMIT_OPEN]) return false;
    advance(lexer);
    lexer->mark_end(lexer);
    state->in_emit = true;
    return accept(lexer, EMIT_OPEN);
  }
  if (lexer->lookahead == '{' && valid[BRACE_ESCAPE]) {
    advance(lexer);
    lexer->mark_end(lexer);
    return accept(lexer, BRACE_ESCAPE);
  }
  lexer->mark_end(lexer);
  if (valid[CONSTANT_OPEN] && looks_like_constant(lexer, state->quote)) {
    return accept(lexer, CONSTANT_OPEN);
  }
  *is_text = true;
  return false;
}

static bool is_placeholder_char(int32_t c) { return is_digit(c) || c == 'n' || c == '%'; }

// Text of a setting value or of a string. `type` is VALUE_TEXT, RAW_TEXT or STRING_TEXT.
// `has_text` tells that the caller has already read, and marked, some of it.
static bool scan_text(State *state, TSLexer *lexer, const bool *valid, enum TokenType type,
                      bool has_text) {
  bool after_blank = false;

  for (;;) {
    int32_t c = lexer->lookahead;
    if (at_line_end(lexer)) break;

    if (state->quote && c == state->quote) {
      if (has_text) break;
      advance(lexer);
      if (lexer->lookahead == state->quote) {
        advance(lexer);
        lexer->mark_end(lexer);
        return accept(lexer, QUOTE_ESCAPE);
      }
      lexer->mark_end(lexer);
      state->quote = 0;
      return accept(lexer, STRING_CLOSE);
    }

    if (c == '{') {
      if (has_text) {
        // The brace is looked at again on the next call, with nothing before it.
        break;
      }
      bool is_text;
      if (scan_brace(state, lexer, valid, &is_text)) return true;
      // The brace alone is a piece of text, even if the check read further.
      return is_text && accept(lexer, type);
    }

    if (c == '%' && state->in_messages && valid[PLACEHOLDER]) {
      if (has_text) break;
      advance(lexer);
      if (is_placeholder_char(lexer->lookahead)) {
        advance(lexer);
        lexer->mark_end(lexer);
        return accept(lexer, PLACEHOLDER);
      }
      has_text = true;
      after_blank = false;
      lexer->mark_end(lexer);
      continue;
    }

    if (c == '\\' && (after_blank || !has_text)) {
      // " \" at the end of a line joins it with the next one.
      advance(lexer);
      advance_blanks(lexer);
      if (at_line_end(lexer) && !lexer->eof(lexer)) {
        if (has_text) return accept(lexer, type);
        advance_newline(lexer);
        lexer->mark_end(lexer);
        return accept(lexer, LINE_CONTINUATION);
      }
      has_text = true;
      after_blank = false;
      lexer->mark_end(lexer);
      continue;
    }

    advance(lexer);
    after_blank = is_blank(c);
    has_text = true;
    lexer->mark_end(lexer);
  }

  if (has_text) return accept(lexer, type);
  if (state->quote) {
    // Unterminated string: close it so that the rest of the script still parses.
    state->quote = 0;
    lexer->mark_end(lexer);
    return accept(lexer, STRING_CLOSE);
  }
  return false;
}

// Text in the argument of a constant.
static bool scan_constant_text(State *state, TSLexer *lexer, const bool *valid) {
  bool has_text = false;
  while (!at_line_end(lexer)) {
    int32_t c = lexer->lookahead;
    if (c == '}' || c == '|') break;
    if (c == ':' && !has_text) break;
    if (c == '{') {
      if (has_text) break;
      bool is_text;
      if (scan_brace(state, lexer, valid, &is_text)) return true;
      return is_text && accept(lexer, CONSTANT_TEXT);
    }
    advance(lexer);
    has_text = true;
    lexer->mark_end(lexer);
  }
  return has_text && accept(lexer, CONSTANT_TEXT);
}

// At "[" at the start of a line.
static bool scan_section_open(State *state, TSLexer *lexer) {
  char name[MAX_SECTION_NAME + 1];
  unsigned length = 0;
  bool closing = false;

  advance(lexer);
  if (lexer->lookahead == '/') {
    advance(lexer);
    closing = true;
  }
  lexer->mark_end(lexer);

  bool well_formed = true;
  while (!at_line_end(lexer) && lexer->lookahead != ']') {
    int32_t c = lexer->lookahead;
    if (length == MAX_SECTION_NAME || !is_word(c)) {
      well_formed = false;
    } else {
      name[length++] = (char)(c >= 'A' && c <= 'Z' ? c - 'A' + 'a' : c);
    }
    advance(lexer);
  }
  if (lexer->lookahead != ']' || length == 0) return false;
  advance(lexer);
  advance_blanks(lexer);
  if (!at_line_end(lexer)) return false;
  name[length] = 0;

  if (state->in_code) {
    bool known = false;
    for (unsigned i = 0; i < sizeof(SECTION_NAMES) / sizeof(*SECTION_NAMES); i++) {
      if (strcmp(name, SECTION_NAMES[i]) == 0) known = true;
    }
    if (!known || !well_formed) return false;
  }

  memset(state, 0, sizeof(*state));
  if (closing) return accept(lexer, SECTION_CLOSE_OPEN);

  state->in_code = well_formed && strcmp(name, "code") == 0;
  state->in_messages =
      well_formed && (strcmp(name, "messages") == 0 || strcmp(name, "custommessages") == 0);
  return accept(lexer, state->in_code ? CODE_SECTION_OPEN : SECTION_OPEN);
}

// Comments of [Code]: "//", "{ }" and "(* *)". Called at the first character.
static bool scan_code_comment(State *state, TSLexer *lexer, const bool *valid) {
  int32_t open = lexer->lookahead;

  if (open == '/') {
    advance(lexer);
    if (lexer->lookahead != '/') return false;
    scan_to_line_end(lexer);
    return accept(lexer, COMMENT);
  }

  if (open == '{') {
    advance(lexer);
    if (lexer->lookahead == '#') {
      if (!valid[EMIT_OPEN]) return false;
      advance(lexer);
      lexer->mark_end(lexer);
      state->in_emit = true;
      return accept(lexer, EMIT_OPEN);
    }
    while (!lexer->eof(lexer)) {
      int32_t c = lexer->lookahead;
      advance(lexer);
      if (c == '}') break;
      if (c == '{' && lexer->lookahead == '#') skip_emit(lexer);
    }
    lexer->mark_end(lexer);
    return accept(lexer, COMMENT);
  }

  // "(*"
  advance(lexer);
  if (lexer->lookahead != '*') return false;
  // The star is left for the loop because "(*)" is a complete comment.
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (c == '*' && lexer->lookahead == ')') {
      advance(lexer);
      break;
    }
  }
  lexer->mark_end(lexer);
  return accept(lexer, COMMENT);
}

// First token of a line outside [Code]: "Key=", "Name:" or anything else.
static bool scan_line_start(State *state, TSLexer *lexer, const bool *valid) {
  if (is_word(lexer->lookahead)) {
    // Message names may have a language prefix, as in "en.WelcomeLabel1".
    while (is_word(lexer->lookahead) || lexer->lookahead == '.' || lexer->lookahead == '-') {
      advance(lexer);
    }
    lexer->mark_end(lexer);
    advance_blanks(lexer);
    if (lexer->lookahead == '=') return accept(lexer, SETTING_KEY);
    if (lexer->lookahead == ':') return accept(lexer, PARAMETER_NAME);
    // Whatever was read is already part of the raw text.
    return scan_text(state, lexer, valid, RAW_TEXT, true);
  }
  return scan_text(state, lexer, valid, RAW_TEXT, false);
}

static bool scan(State *state, TSLexer *lexer, const bool *valid) {
  bool recovering = valid[ERROR_SENTINEL];

  // Contents of strings and constants keep their leading blanks.
  if (!state->in_emit && !state->in_directive) {
    if (!recovering && valid[CONSTANT_TEXT]) return scan_constant_text(state, lexer, valid);
    if (state->quote && (recovering || valid[STRING_TEXT])) {
      return scan_text(state, lexer, valid, STRING_TEXT, false);
    }
  }

  // Blanks and line breaks.
  bool new_line = false;
  uint32_t skipped = 0;
  for (;;) {
    if (is_blank(lexer->lookahead)) {
      skip(lexer);
      skipped++;
      continue;
    }
    if (lexer->lookahead != '\n' && lexer->lookahead != '\r') break;

    if (state->in_emit || state->quote) {
      // Unterminated {#...}.
      bool in_emit = state->in_emit;
      state->in_emit = false;
      if (in_emit) {
        lexer->mark_end(lexer);
        return accept(lexer, EMIT_CLOSE);
      }
      state->quote = 0;
    }
    if (state->in_directive) {
      state->in_directive = false;
      advance_newline(lexer);
      lexer->mark_end(lexer);
      return accept(lexer, DIRECTIVE_END);
    }
    if (valid[NEWLINE] && !state->in_code) {
      advance_newline(lexer);
      lexer->mark_end(lexer);
      return accept(lexer, NEWLINE);
    }
    skip(lexer);
    new_line = true;
    skipped = 0;
  }

  if (lexer->eof(lexer)) {
    lexer->mark_end(lexer);
    if (state->in_emit) {
      state->in_emit = false;
      return accept(lexer, EMIT_CLOSE);
    }
    if (state->in_directive) {
      state->in_directive = false;
      return accept(lexer, DIRECTIVE_END);
    }
    return !recovering && valid[NEWLINE] && accept(lexer, NEWLINE);
  }

  int32_t c = lexer->lookahead;

  if (state->in_emit) {
    if (c != '}' || !valid[EMIT_CLOSE]) return false;
    advance(lexer);
    lexer->mark_end(lexer);
    state->in_emit = false;
    return accept(lexer, EMIT_CLOSE);
  }

  if (c == '\\' && (skipped > 0 || new_line)) {
    advance(lexer);
    advance_blanks(lexer);
    if (at_line_end(lexer) && !lexer->eof(lexer)) {
      advance_newline(lexer);
      lexer->mark_end(lexer);
      return accept(lexer, LINE_CONTINUATION);
    }
    // "\text" can only be the text of a value here.
    lexer->mark_end(lexer);
    if (recovering || !valid[VALUE_TEXT]) return false;
    return scan_text(state, lexer, valid, VALUE_TEXT, true);
  }

  if (state->in_directive) {
    if (c == ';' && valid[DIRECTIVE_END]) {
      scan_to_line_end(lexer);
      return accept(lexer, COMMENT);
    }
    if (c == '/' && valid[DIRECTIVE_END]) {
      advance(lexer);
      if (lexer->lookahead != '/') return false;
      scan_to_line_end(lexer);
      return accept(lexer, COMMENT);
    }
    // #error takes plain text.
    if (!recovering && valid[VALUE_TEXT]) return scan_text(state, lexer, valid, VALUE_TEXT, false);
    return false;
  }

  if (c == '#' || c == '[' || c == ';' || c == '/') {
    bool line_start = new_line || lexer->get_column(lexer) == skipped;
    if (line_start) {
      if (c == '#') {
        advance(lexer);
        lexer->mark_end(lexer);
        // #13 and #$0D are characters in Pascal.
        if (state->in_code && (is_digit(lexer->lookahead) || lexer->lookahead == '$')) return false;
        state->in_directive = true;
        return accept(lexer, DIRECTIVE_HASH);
      }
      if (c == '[') {
        lexer->mark_end(lexer);
        return scan_section_open(state, lexer);
      }
      if (c == ';' && !state->in_code) {
        scan_to_line_end(lexer);
        return accept(lexer, COMMENT);
      }
      if (c == '/' && !state->in_code) {
        advance(lexer);
        if (lexer->lookahead == '/') {
          scan_to_line_end(lexer);
          return accept(lexer, COMMENT);
        }
        lexer->mark_end(lexer);
        if (recovering || !valid[RAW_TEXT]) return false;
        return scan_text(state, lexer, valid, RAW_TEXT, true);
      }
    }
  }

  if (state->in_code) {
    if (c == '/' || c == '{' || c == '(') return scan_code_comment(state, lexer, valid);
    if (c == '\'' && valid[SINGLE_QUOTE_OPEN]) {
      advance(lexer);
      lexer->mark_end(lexer);
      state->quote = '\'';
      return accept(lexer, SINGLE_QUOTE_OPEN);
    }
    return false;
  }

  if (recovering) return false;

  if (valid[RAW_TEXT]) return scan_line_start(state, lexer, valid);
  if (valid[VALUE_TEXT]) return scan_text(state, lexer, valid, VALUE_TEXT, false);

  if (valid[PARAMETER_NAME] && is_word(c)) {
    while (is_word(lexer->lookahead)) advance(lexer);
    lexer->mark_end(lexer);
    return accept(lexer, PARAMETER_NAME);
  }

  // Parameter values.
  if (c == '"' && valid[DOUBLE_QUOTE_OPEN]) {
    advance(lexer);
    lexer->mark_end(lexer);
    state->quote = '"';
    return accept(lexer, DOUBLE_QUOTE_OPEN);
  }
  if (c == '\'' && valid[SINGLE_QUOTE_OPEN]) {
    advance(lexer);
    lexer->mark_end(lexer);
    state->quote = '\'';
    return accept(lexer, SINGLE_QUOTE_OPEN);
  }
  if (c == '{' && valid[EMIT_OPEN]) {
    bool is_text;
    return scan_brace(state, lexer, valid, &is_text);
  }
  return false;
}

void *tree_sitter_innosetup_external_scanner_create(void) { return ts_calloc(1, sizeof(State)); }

void tree_sitter_innosetup_external_scanner_destroy(void *payload) { ts_free(payload); }

unsigned tree_sitter_innosetup_external_scanner_serialize(void *payload, char *buffer) {
  memcpy(buffer, payload, sizeof(State));
  return sizeof(State);
}

void tree_sitter_innosetup_external_scanner_deserialize(void *payload, const char *buffer,
                                                        unsigned length) {
  memset(payload, 0, sizeof(State));
  if (length == sizeof(State)) memcpy(payload, buffer, sizeof(State));
}

bool tree_sitter_innosetup_external_scanner_scan(void *payload, TSLexer *lexer,
                                                 const bool *valid_symbols) {
  return scan((State *)payload, lexer, valid_symbols);
}
