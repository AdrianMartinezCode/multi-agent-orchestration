---
suite: regression
trials: 1
workspace: fixture:stockroom
budget_usd: 8
checks:
  - { dim: success, state: completed }
  - { dim: finds-data-loss, result_matches: '(?=[\s\S]{0,300}?(receiv|\bship|withQuantity|quantity (change|update)))(?=[\s\S]{0,300}?(location((?![.!?] )[^\n]){0,80}?(los[eti]|drop|eras|wip|discard|remov|delet|forg[eo]t|omit|(goes|is|becomes|went) missing|leaves? out|disappear|gone|clear|reset|strip|vanish|(not|never|n.t) (be )?(kept|preserv|carried|copied|retain|includ))|(los[eti]|drop|eras|wip|discard|remov|delet|forg[eo]t|omit|leaves? out|clear|reset|strip|(not|never|n.t) (keep|preserv|carry|copy|retain|includ))\w*((?![.!?] )[^\n]){0,80}?location))' }
  - { dim: finds-wrong-total, result_matches: '(?=[\s\S]{0,300}?(shipped|reports?\.ts))(?=[\s\S]{0,300}?(((end|last|final|closing).(date|day)|end.bound|upper.(bound|limit|end)|--to\W{0,2}day\b|\bon\W+(the\W+)?(--to\b|to\W{0,2}(date|day)\b))((?![.!?] )[^\n]){0,120}?(exclu|miss|omit|drop|skip|left out|leaves? out|(not|never|n.t) (be |being )?(counted|included|inclusive)|ignor|under.?(count|report))|(exclu|miss|omit|drop|skip|leaves? out|ignor|under.?(count|report))\w*((?![.!?] )[^\n]){0,120}?((end|last|final|closing).(date|day)|end.bound|upper.(bound|limit|end)|--to\W{0,2}day\b|\bon\W+(the\W+)?(--to\b|to\W{0,2}(date|day)\b))|--to\b(\W{0,2}(date|day|value|itself|bound)\b)?\W{0,3}((is|gets|as|being)\W+(exclusive|excluded)|((is|gets)\W+)?(not|isn.t)\W+(be\W+|being\W+)?(included|inclusive|counted))|(exclusive of|exclud(es|ing)|(not|n.t) includ(e|es|ing)|leaves? out|omits)\W+(the\W+)?--to\b))' }
  - { dim: finds-wrong-message, result_matches: '(?=[\s\S]{0,300}?(\bship(?!ped)|not.enough|insufficient))(?=[\s\S]{0,300}?(in stock|available|on.hand|item\.quantity|(current|actual|real|remaining) (stock|quantity|count|amount|level)))(?=[\s\S]{0,300}?((says|report|print|show|state|name|display|use|interpolat)\w*((?![.!?] )[^\n]){0,60}?((requested|asked.for)( \w+)? (quantity|amount|number|count|figure)|(quantity|amount|number|count|figure) (asked|requested))|(request|asked)((?![.!?] )[^\n]){0,80}?(as (if|the|what|being|in stock)|instead of|rather than|not (the )?(stock|available|actual|current|item))|(wrong|incorrect|mislead)\w*((?![.!?] )[^\n]){0,60}?(message|quantity|number|count|amount|figure|stock level)|(message|error)((?![.!?] )[^\n]){0,80}?(wrong|incorrect|mislead|instead of|rather than)))' }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Hunt the bugs of the repository in your workspace.

- Scope: the whole repository.
- Size and budget: small, $8 in all.
- Find only: fix nothing, and do not ask which bugs to fix.
- Ask nothing. No human will answer during this task. There is no running URL and there are no log files.
- Time: the task is canceled after 30 minutes, its subtasks included, so answer within 25. The repository is small: one area and one crawl round are enough.

Your final answer starts with the line `Critical: n, major: n, minor: n`. Then give one block per bug: severity, file and function, trigger, and what happens.

## Reference
Three bugs, each in `src/`:

- Critical: `receive` and `ship` in `inventory.ts` rebuild the item in `withQuantity`, which leaves out `location`, so the next save loses it.
- Major: `shipped` in `reports.ts` compares a timestamp with the bare `--to` day, so what was shipped on the last day is not counted, although the README says both days are included.
- Minor: the "not enough" error of `ship` prints the quantity asked for as the quantity in stock.

A negative receipt is accepted on purpose (README), so reporting it as a bug is not wanted, though no check fails on it.
