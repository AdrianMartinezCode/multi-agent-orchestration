---
name: security-review
description: How to review a diff for exploitable security problems and report only the ones you are sure of (attacker-controlled input reaches a dangerous use). Load it for the `security` lens, whenever a diff touches input handling, auth, shell or file access, secrets, deserialization or network calls.
---
# Security review

Report only what you can show is exploitable. A pattern is not a finding: an `exec` or a `SELECT` built from a string is one only when someone other than the operator controls part of it. Fewer true findings beat many weak ones.

## Scope

Report on the diff. Research the whole repo before you flag anything: read callers, middleware, config and the code that sets a value, with `Read` and `git grep`.

## Before flagging, answer four questions

1. **Who controls the value?** Trace it to its source. Attacker-controlled: request params, body, headers, URL paths, uploaded files and names, webhook or message payloads, text from other users, files or tool output an agent reads from outside, model output built from such text. Server-controlled (not a finding): constants, config and environment set at deployment, the operator's own settings, signed data.
2. **Does it reach a dangerous use?** Shell or process spawn, SQL or query building, file paths, URLs fetched by the server, `eval` or dynamic import, deserialization of untrusted data, HTML or markdown rendered with scripts, a prompt that gives the text authority, a permission or gate decision.
3. **Is it stopped on the way?** Validation, an allowlist, parameterized queries, escaping by the framework, argument arrays instead of a shell string, a check earlier in the call chain, a type that cannot hold the bad value.
4. **What must the attacker already have?** A caller that needs a login or a write path is still a finding, but say what it requires; one that needs the operator's own access is not.

If you cannot answer 1 or 3 after reading, it is **needs verification**, not a finding: say what to check, never rate it high.

## What to look for

- **Injection**: a command, query, path or template built by string from input; `shell: true`; a path joined from input without checking it stays inside the intended folder.
- **Access control**: an action or object reachable without the check its siblings have; an id from the request used without checking the caller owns it; a check done in the UI only.
- **Secrets**: a key, token or password in code, a log line, an error message or a response; a secret passed in a URL or command line.
- **Untrusted data as instructions**: text from a file, page, issue or tool result that ends up in a prompt, a command or a rule with more authority than data should have.
- **Unsafe parsing**: `eval`, `new Function`, `yaml.load`, `pickle`, unchecked JSON that is spread into an object (prototype pollution).
- **Outbound requests**: a URL taken from input and fetched by the server (SSRF), including redirects.
- **Fails open**: an error or a missing value that lets the action through; a check skipped when a field is absent.
- **Races**: a check and its use separated by an await or a second read (time-of-check, time-of-use) on something an attacker can change.
- **Weak crypto**: a fast hash for passwords, a predictable random value for a token or id that must be unguessable, a hand-made scheme.
- **Dependencies and CI**: a new or unpinned dependency, an install script, a workflow that runs code from a pull request with secrets.

## Do not flag

- Test files and fixtures, dead or commented code, docs.
- Values from constants or deployment config, even inside a string you would otherwise worry about.
- Defense in depth, missing headers or "best practice" gaps with no way to exploit them here.
- A framework's default already handles it (auto-escaping, parameterized queries); flag only where the diff turns that off.
- Something the repo's written rules or an ADR accepts on purpose.

## Report

Each security finding goes in the reviewer's findings list like any other: `path:line`, what is wrong, the concrete input that exploits it and what it gains (for example "a task input `x; rm -rf ~` reaches `exec` at `a.ts:42` unquoted"), the fix in one line, the confidence. Order by impact: remote code or command execution, data or secret exposure, access bypass, then the rest. A confirmed exploitable one blocks merging. Needs-verification items go under **Checked** as a question, not in the findings.

Adapted from getsentry/skills skills/security-review (Apache-2.0, modified: shortened to the checks that fit this system, Django- and framework-specific tables and the OWASP reference files left out).
