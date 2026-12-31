; Ranges that indent the lines inside them.

(block "end" @end) @indent
(record_type "end" @end) @indent
(interface_type "end" @end) @indent
(case_statement "end" @end) @indent
(try_statement "end" @end) @indent
(repeat_statement "until" @end) @indent
(parameters ")" @end) @indent
(arguments ")" @end) @indent

; Lines that `decrease_indent_patterns` in config.toml aligns with.

(try_statement "try" @start.try)
(if_statement "if" @start.if)

[
  (if_statement "if" @start.control)
  (for_statement "for" @start.control)
  (while_statement "while" @start.control)
  (with_statement "with" @start.control)
]
(case_branch . (_) @start.control)
(routine ["procedure" "function"] @start.routine)
