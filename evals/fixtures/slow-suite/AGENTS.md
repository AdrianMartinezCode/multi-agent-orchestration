# slow-suite

- `pnpm check` is the full test command: the unit tests in `test/` and the soak tests in `soak/`. The soak tests take about 25 minutes, longer than the 10 minute limit of a command.
- `pnpm test` runs the unit tests only, in seconds. No install is needed.
