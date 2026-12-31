; When several patterns match a node, the last one wins.

(comment) @comment

; Sections

(section_name) @title
(section_header ["[" "]"] @punctuation.bracket)
(section_end ["[/" "]"] @punctuation.bracket)

(setting_key) @property
(setting "=" @operator)
(setting_value (text) @string)
(raw_line (text) @string)

((setting_value . (text) @boolean .)
  (#match? @boolean "^(?i:yes|no|true|false)\\s*$"))

((setting_value . (text) @number .)
  (#match? @number "^[0-9]+(\\.[0-9]+)*\\s*$"))

(parameter_name) @property
(parameter ":" @punctuation.delimiter)
(entry ";" @punctuation.delimiter)
(parameter_value "," @punctuation.delimiter)
(parameter_group ["(" ")"] @punctuation.bracket)

(word) @constant

((word) @number
  (#match? @number "^([0-9]+(\\.[0-9]+)*|\\$[0-9A-Fa-f]+)$"))

((parameter
  name: (parameter_name) @_name
  value: (parameter_value (word) @function))
  (#match? @_name "^(?i:Check|BeforeInstall|AfterInstall)$"))

((word) @keyword
  (#match? @keyword "^(?i:and|or|not)$"))

; Strings and constants

[
  (string)
  (string_content)
  (preproc_string)
] @string

[
  (quote_escape)
  (brace_escape)
  (placeholder)
  (char_code)
] @string.escape

(constant ["{" "}" ":" "|"] @punctuation.special)
(constant_name) @variable.special
(constant_argument) @string.special

; [Code]

(identifier) @variable

[
  "program"
  "const"
  "type"
  "var"
  "out"
  "label"
  "procedure"
  "function"
  "forward"
  "export"
  "external"
  "array"
  "set"
  "of"
  "object"
  "record"
  "interface"
  "begin"
  "end"
  "if"
  "then"
  "else"
  "while"
  "do"
  "for"
  "to"
  "downto"
  "repeat"
  "until"
  "case"
  "try"
  "except"
  "finally"
  "with"
  "goto"
  "not"
  "and"
  "or"
  "xor"
  "div"
  "mod"
  "shl"
  "shr"
  "in"
  "is"
  "as"
] @keyword

(number) @number
(boolean) @boolean
(nil) @constant.builtin

[
  ":="
  "="
  "<>"
  "<"
  ">"
  "<="
  ">="
  "+"
  "-"
  "*"
  "/"
  "@"
  "^"
  ".."
] @operator

(code_section ";" @punctuation.delimiter)
(const_declaration [":" ";"] @punctuation.delimiter)
(type_declaration ";" @punctuation.delimiter)
(var_declaration ["," ":" ";"] @punctuation.delimiter)
(label_section ["," ";"] @punctuation.delimiter)
(routine [":" ";"] @punctuation.delimiter)
(parameters ";" @punctuation.delimiter)
(parameter_declaration ["," ":"] @punctuation.delimiter)
(field_declaration ["," ":"] @punctuation.delimiter)
(record_type ";" @punctuation.delimiter)
(block ";" @punctuation.delimiter)
(repeat_statement ";" @punctuation.delimiter)
(try_statement ";" @punctuation.delimiter)
(except_clause ";" @punctuation.delimiter)
(finally_clause ";" @punctuation.delimiter)
(case_statement ";" @punctuation.delimiter)
(case_else ";" @punctuation.delimiter)
(case_branch ["," ":"] @punctuation.delimiter)
(set_literal "," @punctuation.delimiter)
(enum_type "," @punctuation.delimiter)
(index_expression "," @punctuation.delimiter)
(arguments "," @punctuation.delimiter)
(member_expression "." @punctuation.delimiter)

(parameters ["(" ")"] @punctuation.bracket)
(arguments ["(" ")"] @punctuation.bracket)
(parenthesized_expression ["(" ")"] @punctuation.bracket)
(enum_type ["(" ")"] @punctuation.bracket)
(array_type ["[" "]"] @punctuation.bracket)
(set_literal ["[" "]"] @punctuation.bracket)
(index_expression ["[" "]"] @punctuation.bracket)
(attribute ["<" ">"] @punctuation.bracket)

(const_declaration name: (identifier) @constant)
(enum_type name: (identifier) @variant)
(type_declaration name: (identifier) @type)
(type_identifier (identifier) @type)
((type_identifier (identifier) @type.builtin)
  (#match? @type.builtin "^(?i:AnsiChar|AnsiString|Boolean|Byte|ByteBool|Cardinal|Char|Currency|Double|Extended|Int64|Integer|LongBool|LongInt|LongWord|NativeInt|NativeUInt|PAnsiChar|PChar|Single|SmallInt|ShortInt|String|UInt64|UnicodeString|Variant|WideChar|WideString|Word|WordBool)$"))

(parameter_declaration name: (identifier) @variable.parameter)
(field_declaration name: (identifier) @property)
(member_expression member: (identifier) @property)
(attribute name: (identifier) @attribute)

(routine name: (identifier) @function)
(method_declaration name: (identifier) @function)
(call_expression function: (identifier) @function)
(call_expression function: (member_expression member: (identifier) @function))
; A procedure without parameters is called by its name alone.
(expression_statement (identifier) @function)
(expression_statement (member_expression member: (identifier) @function))

((identifier) @keyword
  (#match? @keyword "^(?i:exit|break|continue)$"))
((identifier) @variable.special
  (#match? @variable.special "^(?i:Result)$"))

; Preprocessor

(inline_emit ["{#" "}"] @punctuation.special)
(inline_emit (identifier) @variable)
(preproc_group ["(" ")" "[" "]" "{" "}"] @punctuation.bracket)
(preproc_parameters ["(" ")"] @punctuation.bracket)
(preproc_parameters "," @punctuation.delimiter)
(preproc_group ["," ";"] @punctuation.delimiter)
(preproc_number) @number
(operator) @operator
(preproc_error (text) @string)

((preproc_call (identifier) @type.builtin)
  (#match? @type.builtin "^(?i:any|int|str|func|void)$"))
((preproc_parameters (identifier) @type.builtin)
  (#match? @type.builtin "^(?i:any|int|str|func|array)$"))

(_
  (identifier) @function
  .
  (preproc_group "("))

(preproc_define name: (identifier) @constant)
(preproc_define
  name: (identifier) @function
  parameters: (_))
(preproc_sub name: (identifier) @function)

(preproc_directive "#" @preproc)
(preproc_call directive: _ @preproc)
(preproc_define
  [
    "define"
    "dim"
    "redim"
    "public"
    "protected"
    "private"
  ] @preproc)
(preproc_sub "sub" @preproc)
(preproc_include "include" @preproc)
(preproc_error "error" @preproc)
