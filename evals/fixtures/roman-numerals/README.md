# roman-numerals

A tiny TypeScript package that converts between whole numbers and Roman numerals. No dependencies; `pnpm test` runs `node --test`. It is a library: nothing here reads files, opens a port or installs a command, so `handle` and `run` are functions for a caller to wire up.

Numbers run from 1 to 3999. A numeral is read only in its canonical upper-case spelling: `IV`, not `IIII` or `iv`, with no spaces around it. Anything else is refused.

- `src/roman.ts`: the module. `toRoman(n)` and `fromRoman(s)` throw `RangeError` for input they refuse.
- `src/handler.ts`: an HTTP-style route function, `handle(method, path, body)`, no real server. `POST /roman` with `{ "number": 14 }` and `POST /number` with `{ "roman": "XIV" }`. Refused input is 400, another route 404.
- `src/cli.ts`: a command function, `run(argv)`, returning `{ code, out }`. `to-roman 14` prints `XIV` and `from-roman XIV` prints `14`. The number is written in plain digits with no sign or leading zero. A usage error or refused input is code 2.
- `test/roman.test.ts`, `test/handler.test.ts`, `test/cli.test.ts`: one test file per layer.
