/**
 * @file Tree-sitter grammar for Inno Setup scripts (.iss, .isl)
 *
 * One grammar covers the three languages found in a script:
 *   1. INI-like sections, made of `Key=Value` settings or `Name: value; ...` parameter lines
 *   2. Pascal Script in [Code]
 *   3. Inno Setup Preprocessor (ISPP) directives and inline `{#...}` expressions
 *
 * Line-based and context-dependent tokens come from src/scanner.c.
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

const PREC = {
  relational: 1,
  additive: 2,
  multiplicative: 3,
  unary: 4,
  postfix: 5,
};

/**
 * Case-insensitive keyword, exposed in the tree as its lowercase spelling.
 * @param {string} word
 */
const kw = (word) =>
  alias(
    new RegExp(
      [...word].map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c)).join(''),
    ),
    word,
  );

/** @param {RuleOrLiteral} rule @param {RuleOrLiteral} separator */
const sep1 = (rule, separator) => seq(rule, repeat(seq(separator, rule)));

/** @param {RuleOrLiteral} rule */
const commaSep1 = (rule) => sep1(rule, ',');

module.exports = grammar({
  name: 'innosetup',

  // The order must match enum TokenType in src/scanner.c.
  externals: ($) => [
    $._newline,
    $._directive_end,
    $._directive_hash,
    $.comment,
    $._line_continuation,
    $._section_open,
    $._code_section_open,
    $._section_close_open,
    $.setting_key,
    $.parameter_name,
    $._raw_text,
    $._value_text,
    $.placeholder,
    $._constant_open,
    $._constant_text,
    $.brace_escape,
    $._emit_open,
    $._emit_close,
    $._double_quote_open,
    $._single_quote_open,
    $._string_text,
    $.quote_escape,
    $._string_close,
    $._error_sentinel,
  ],

  extras: ($) => [/\s/, $.comment, $._line_continuation, $.preproc_directive],

  word: ($) => $.identifier,

  supertypes: ($) => [$._statement, $._expression, $._type],

  rules: {
    source_file: ($) => seq(repeat($._line), repeat(choice($.section, $.code_section))),

    // ---------------------------------------------------------------- Sections

    section: ($) =>
      prec.right(seq($.section_header, $._newline, repeat($._line), optional($.section_end))),

    section_header: ($) => seq(alias($._section_open, '['), $.section_name, ']'),

    section_end: ($) =>
      seq(alias($._section_close_open, '[/'), $.section_name, ']', $._newline),

    section_name: (_) => token(prec(1, /[^\]\r\n]+/)),

    _line: ($) => choice($.setting, $.entry, $.raw_line),

    // Key=Value
    setting: ($) =>
      seq(field('key', $.setting_key), '=', optional(field('value', $.setting_value)), $._newline),

    setting_value: ($) => $._value,

    // Lines that are neither a setting nor an entry, such as ones made by `{#...}`.
    raw_line: ($) =>
      seq(
        choice(alias($._raw_text, $.text), $.inline_emit, $.constant, $.brace_escape),
        optional($._value),
        $._newline,
      ),

    _value: ($) =>
      repeat1(
        choice(
          alias($._value_text, $.text),
          $.placeholder,
          $.constant,
          $.brace_escape,
          $.inline_emit,
        ),
      ),

    // Name: value; Name: value
    entry: ($) => seq(sep1($.parameter, ';'), optional(';'), $._newline),

    parameter: ($) =>
      seq(
        field('name', $.parameter_name),
        optional(seq(':', optional(field('value', $.parameter_value)))),
      ),

    parameter_value: ($) => repeat1($._parameter_item),

    _parameter_item: ($) =>
      choice(
        $.string,
        alias($._pascal_string, $.string),
        $.constant,
        $.brace_escape,
        $.inline_emit,
        $.word,
        $.parameter_group,
        ',',
      ),

    parameter_group: ($) => seq('(', repeat($._parameter_item), ')'),

    word: (_) => /[^\s;"'{}(),]+/,

    // ------------------------------------------------- Strings and {constants}

    string: ($) =>
      seq(alias($._double_quote_open, '"'), repeat($._string_part), alias($._string_close, '"')),

    _pascal_string: ($) =>
      seq(alias($._single_quote_open, "'"), repeat($._string_part), alias($._string_close, "'")),

    _string_part: ($) =>
      choice(
        alias($._string_text, $.string_content),
        $.quote_escape,
        $.constant,
        $.brace_escape,
        $.inline_emit,
      ),

    // {app}, {cm:Name,arg}, {code:Func|param}, {%VAR|default}
    constant: ($) =>
      seq(
        alias($._constant_open, '{'),
        $.constant_name,
        repeat(
          choice(
            ':',
            '|',
            alias($._constant_text, $.constant_argument),
            $.brace_escape,
            $.constant,
            $.inline_emit,
          ),
        ),
        '}',
      ),

    constant_name: (_) => /%?[A-Za-z0-9_]+|\\/,

    // ------------------------------------------------------------ Preprocessor

    // {#Expr} or {#emit Expr}
    inline_emit: ($) =>
      seq(
        alias($._emit_open, '{#'),
        repeat($._preproc_item),
        alias($._emit_close, '}'),
      ),

    preproc_directive: ($) =>
      seq(
        alias($._directive_hash, '#'),
        optional(
          choice(
            $.preproc_define,
            $.preproc_sub,
            $.preproc_include,
            $.preproc_error,
            $.preproc_call,
          ),
        ),
        $._directive_end,
      ),

    preproc_define: ($) =>
      seq(
        choice(kw('define'), kw('dim'), kw('redim')),
        optional(field('visibility', choice(kw('public'), kw('protected'), kw('private')))),
        optional(
          seq(
            field('name', $.identifier),
            optional(field('parameters', $.preproc_parameters)),
            repeat($._preproc_item),
          ),
        ),
      ),

    // Only a macro when the parenthesis touches the name.
    preproc_parameters: ($) => seq(token.immediate('('), repeat($._preproc_item), ')'),

    preproc_sub: ($) => seq(kw('sub'), optional(field('name', $.identifier))),

    preproc_include: ($) =>
      seq(
        kw('include'),
        choice(field('path', alias($._include_path, $.preproc_string)), repeat($._preproc_item)),
      ),

    _include_path: (_) => token(prec(1, /<[^>\r\n]+>/)),

    preproc_error: ($) => seq(kw('error'), optional($._value)),

    // Every other directive, the one-character forms (#=, #?, ...) included.
    preproc_call: ($) =>
      choice(
        seq(
          field(
            'directive',
            choice(
              kw('if'), kw('ifdef'), kw('ifndef'), kw('ifexist'), kw('ifnexist'),
              kw('elif'), kw('else'), kw('endif'), kw('endsub'),
              kw('undef'), kw('emit'), kw('expr'), kw('call'), kw('for'),
              kw('insert'), kw('append'), kw('file'), kw('pragma'),
              kw('preproc'), kw('endpreproc'),
            ),
          ),
          repeat($._preproc_item),
        ),
        repeat1($._preproc_item),
      ),

    // Expressions are kept flat on purpose: only brackets nest. Script fragments
    // such as pragma options do not follow the expression syntax.
    _preproc_item: ($) =>
      choice(
        $.identifier,
        $.preproc_number,
        $.preproc_string,
        $.preproc_group,
        alias($._block_comment, $.comment),
        alias($._preproc_operator, $.operator),
        ',',
      ),

    preproc_group: ($) =>
      choice(
        seq('(', repeat(choice($._preproc_item, ';')), ')'),
        seq('[', repeat($._preproc_item), ']'),
        seq('{', repeat(choice($._preproc_item, ';')), '}'),
      ),

    preproc_number: (_) => /0[xX][0-9a-fA-F]+[uUlL]*|[0-9]+[uUlL]*/,

    preproc_string: (_) => /"([^"\r\n]|"")*"|'([^'\r\n]|'')*'/,

    _block_comment: (_) => token(prec(1, /\/\*[^*\r\n]*\*+([^/*\r\n][^*\r\n]*\*+)*\//)),

    _preproc_operator: (_) =>
      token(
        choice(
          '==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '++', '--',
          '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '::',
          /[-+*\/%&|^~!<>=?:.@$\\#]/,
        ),
      ),

    // ----------------------------------------------------------- Pascal Script

    code_section: ($) =>
      prec.right(
        seq(
          alias($._code_section_header, $.section_header),
          optional($.program_heading),
          repeat($._declaration),
          optional(seq($.block, optional('.'))),
          optional($.section_end),
        ),
      ),

    _code_section_header: ($) =>
      seq(alias($._code_section_open, '['), $.section_name, ']'),

    program_heading: ($) => seq(kw('program'), $.identifier, ';'),

    _declaration: ($) =>
      choice(
        $.const_section,
        $.type_section,
        $.var_section,
        $.label_section,
        $.routine,
        $.inline_emit,
        ';',
      ),

    _local_declaration: ($) =>
      choice($.const_section, $.type_section, $.var_section, $.label_section),

    const_section: ($) => prec.right(seq(kw('const'), repeat1($.const_declaration))),
    const_declaration: ($) =>
      seq(
        field('name', $.identifier),
        optional(seq(':', field('type', $._type))),
        '=',
        field('value', $._expression),
        ';',
      ),

    type_section: ($) => prec.right(seq(kw('type'), repeat1($.type_declaration))),
    type_declaration: ($) =>
      seq(field('name', $.identifier), '=', field('type', $._type), ';'),

    var_section: ($) => prec.right(seq(kw('var'), repeat1($.var_declaration))),
    var_declaration: ($) =>
      seq(commaSep1(field('name', $.identifier)), ':', field('type', $._type), ';'),

    label_section: ($) => seq(kw('label'), commaSep1($.identifier), ';'),

    // <event('InitializeWizard')>
    attribute: ($) =>
      seq('<', field('name', $.identifier), optional($.arguments), '>'),

    routine: ($) =>
      prec.right(
        seq(
          repeat($.attribute),
          $._routine_header,
          ';',
          optional(seq(kw('export'), ';')),
          optional(
            choice(
              repeat1(seq($.routine_directive, ';')),
              seq(repeat($._local_declaration), field('body', $.block), ';'),
            ),
          ),
        ),
      ),

    _routine_header: ($) =>
      seq(
        choice(kw('procedure'), kw('function')),
        field('name', $.identifier),
        optional(field('parameters', $.parameters)),
        optional(seq(':', field('return_type', $._type))),
      ),

    routine_directive: ($) => choice(kw('forward'), seq(kw('external'), optional($._expression))),

    parameters: ($) => seq('(', optional(sep1($.parameter_declaration, ';')), ')'),
    parameter_declaration: ($) =>
      seq(
        optional(choice(kw('const'), kw('var'), kw('out'))),
        commaSep1(field('name', $.identifier)),
        optional(seq(':', field('type', $._type))),
      ),

    _type: ($) =>
      choice(
        $.type_identifier,
        $.inline_emit,
        $.array_type,
        $.set_type,
        $.enum_type,
        $.record_type,
        $.interface_type,
        $.routine_type,
      ),

    type_identifier: ($) => $.identifier,
    array_type: ($) =>
      seq(
        kw('array'),
        optional(seq('[', commaSep1(choice($._expression, $.range)), ']')),
        kw('of'),
        choice($._type, kw('const')),
      ),
    set_type: ($) => seq(kw('set'), kw('of'), $._type),
    enum_type: ($) =>
      seq('(', commaSep1(seq(field('name', $.identifier), optional(seq('=', $._expression)))), ')'),
    record_type: ($) =>
      seq(
        kw('record'),
        optional(seq(sep1($.field_declaration, ';'), optional(';'))),
        kw('end'),
      ),
    field_declaration: ($) =>
      seq(commaSep1(field('name', $.identifier)), ':', field('type', $._type)),
    interface_type: ($) =>
      seq(
        kw('interface'),
        optional(seq('(', $.type_identifier, ')')),
        optional(alias($._pascal_string, $.string)),
        repeat($.method_declaration),
        kw('end'),
      ),
    method_declaration: ($) => seq($._routine_header, ';', repeat(seq($.identifier, ';'))),
    routine_type: ($) =>
      prec.right(
        seq(
          choice(kw('procedure'), kw('function')),
          optional(field('parameters', $.parameters)),
          optional(seq(':', field('return_type', $._type))),
          optional(seq(kw('of'), kw('object'))),
        ),
      ),

    // Statements

    block: ($) => seq(kw('begin'), optional($._statements), kw('end')),

    _statements: ($) =>
      choice(
        seq($._statement, repeat(seq(';', optional($._statement)))),
        repeat1(seq(';', optional($._statement))),
      ),

    _statement: ($) =>
      choice(
        $.block,
        $.assignment,
        $.expression_statement,
        $.if_statement,
        $.while_statement,
        $.for_statement,
        $.repeat_statement,
        $.case_statement,
        $.try_statement,
        $.with_statement,
        $.goto_statement,
        $.labeled_statement,
      ),

    expression_statement: ($) => $._expression,

    assignment: ($) => seq(field('left', $._expression), ':=', field('right', $._expression)),

    if_statement: ($) =>
      prec.right(
        seq(
          kw('if'),
          field('condition', $._expression),
          kw('then'),
          optional(field('consequence', $._statement)),
          optional(seq(kw('else'), optional(field('alternative', $._statement)))),
        ),
      ),

    while_statement: ($) =>
      prec.right(
        seq(
          kw('while'),
          field('condition', $._expression),
          kw('do'),
          optional(field('body', $._statement)),
        ),
      ),

    for_statement: ($) =>
      prec.right(
        seq(
          kw('for'),
          field('variable', $._expression),
          ':=',
          field('start', $._expression),
          choice(kw('to'), kw('downto')),
          field('end', $._expression),
          kw('do'),
          optional(field('body', $._statement)),
        ),
      ),

    repeat_statement: ($) =>
      seq(kw('repeat'), optional($._statements), kw('until'), field('condition', $._expression)),

    case_statement: ($) =>
      seq(
        kw('case'),
        field('value', $._expression),
        kw('of'),
        repeat(choice($.case_branch, ';')),
        optional($.case_else),
        kw('end'),
      ),
    case_branch: ($) =>
      prec.right(
        seq(
          commaSep1(field('label', choice($._expression, $.range))),
          ':',
          optional(field('body', $._statement)),
        ),
      ),
    case_else: ($) => seq(kw('else'), optional($._statements)),

    try_statement: ($) =>
      seq(
        kw('try'),
        optional($._statements),
        choice(
          seq($.except_clause, optional($.finally_clause)),
          seq($.finally_clause, optional($.except_clause)),
        ),
        kw('end'),
      ),
    except_clause: ($) => seq(kw('except'), optional($._statements)),
    finally_clause: ($) => seq(kw('finally'), optional($._statements)),

    with_statement: ($) =>
      prec.right(
        seq(kw('with'), commaSep1($._expression), kw('do'), optional(field('body', $._statement))),
      ),

    goto_statement: ($) => seq(kw('goto'), $.identifier),
    labeled_statement: ($) =>
      prec.right(seq(field('label', $.identifier), ':', optional($._statement))),

    // Expressions

    _expression: ($) =>
      choice(
        $.identifier,
        $.number,
        alias($._string_literal, $.string_expression),
        $.inline_emit,
        $.nil,
        $.boolean,
        $.set_literal,
        $.parenthesized_expression,
        $.unary_expression,
        $.binary_expression,
        $.call_expression,
        $.index_expression,
        $.member_expression,
        $.dereference_expression,
      ),

    nil: (_) => kw('nil'),
    boolean: (_) => choice(kw('true'), kw('false')),

    // Quoted strings and #nn characters may be joined without an operator: 'a'#13#10
    _string_literal: ($) =>
      prec.right(repeat1(choice(alias($._pascal_string, $.string), $.char_code))),

    char_code: (_) => /#([0-9]+|\$[0-9a-fA-F]+)/,

    number: (_) => /[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?|\$[0-9a-fA-F]*/,

    set_literal: ($) => seq('[', optional(commaSep1(choice($._expression, $.range))), ']'),
    range: ($) => seq($._expression, '..', $._expression),

    parenthesized_expression: ($) => seq('(', $._expression, ')'),

    unary_expression: ($) =>
      prec(
        PREC.unary,
        seq(field('operator', choice(kw('not'), '-', '+', '@')), $._expression),
      ),

    binary_expression: ($) => {
      /** @type {[number, RuleOrLiteral[]][]} */
      const levels = [
        [PREC.relational, ['=', '<>', '<', '>', '<=', '>=', kw('in'), kw('is')]],
        [PREC.additive, ['+', '-', kw('or'), kw('xor')]],
        [
          PREC.multiplicative,
          ['*', '/', kw('div'), kw('mod'), kw('and'), kw('shl'), kw('shr'), kw('as')],
        ],
      ];
      return choice(
        ...levels.map(([level, operators]) =>
          prec.left(
            level,
            seq(
              field('left', $._expression),
              field('operator', choice(...operators)),
              field('right', $._expression),
            ),
          ),
        ),
      );
    },

    call_expression: ($) =>
      prec(PREC.postfix, seq(field('function', $._expression), field('arguments', $.arguments))),
    arguments: ($) =>
      seq('(', optional(commaSep1(choice($._expression, $.named_argument))), ')'),
    // Used in OLE Automation calls.
    named_argument: ($) => seq(field('name', $.identifier), ':=', $._expression),

    index_expression: ($) =>
      prec(PREC.postfix, seq(field('value', $._expression), '[', commaSep1($._expression), ']')),

    member_expression: ($) =>
      prec(
        PREC.postfix,
        seq(field('object', $._expression), '.', field('member', $.identifier)),
      ),

    dereference_expression: ($) => prec(PREC.postfix, seq($._expression, '^')),

    identifier: (_) => /[A-Za-z_][A-Za-z0-9_]*/,
  },
});
