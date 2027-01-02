---
name: crawl-method
description: The situations to try when reading code for bugs, the format of a finding, how to grade it, and what is not a bug. Load it at the start of every crawl task.
---

# Crawl method

## Situations

Name a situation, then follow the code that handles it. The failure paths hold the worst bugs.

- A server or service that is down, refuses or is slow.
- Large data: long lists, big files, long text.
- Keyboard only; double click; reload.
- Several tabs; a restart in the middle; two users or runs at once.

## A finding

Add it to the file as soon as you have it, so a timeout loses nothing.

```
### <prefix>-<n> <title>
Area: | Severity guess: critical|major|minor | Confidence: 0-100 | Security: yes|no
Place: path:line
Trigger: exact steps or input
Happens:
Should happen: and why (doc, decision, or plain sense)
Cheapest proof: command, query or test
```

- **Id:** `<prefix>` is the id prefix your task gives, such as `A1`; `<n>` counts from 1.
- **Trigger:** every trigger you know, not only the first. A fix covers what the report says.
- **Cheapest proof:** prefer a command, a query or a dry run to a new test.
- **Confidence:** lower when "should happen" rests on plain sense alone.

End the file with `## Not reached`: the areas, paths and situations you did not look at. The next round starts there.

## Severity

- **Critical:** in normal use, data lost or corrupted, a usable security hole, or a wrong action in the human's name.
- **Major:** a wrong result or a block, with a workaround or in a less common case.
- **Minor:** the rest.

## Not bugs

- Typos in tests, missing coverage, style, or a feature nobody built.
- Anything an accepted decision covers. If the code follows a decision that looks harmful, say so in one line after the findings, not as a finding.
