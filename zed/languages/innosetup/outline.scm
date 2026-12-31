(section
  (section_header) @name) @item

(code_section
  (section_header) @name) @item

(routine
  ["procedure" "function"] @context
  name: (identifier) @name) @item

(type_declaration
  name: (identifier) @name) @item

(preproc_directive
  (preproc_define
    "define" @context
    name: (identifier) @name)) @item

(preproc_directive
  (preproc_sub
    "sub" @context
    name: (identifier) @name)) @item
