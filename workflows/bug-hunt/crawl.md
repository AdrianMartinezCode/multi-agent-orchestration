---
name: crawl
description: The bug crawler reads each area and the UX evaluator uses the pages, in two rounds at most
agent: bug-crawler
next: [validate]
order: 3
---
**In:** `map.md`.

**Round 1:** one `bug-crawler` task per area (brief: crawl). For a UI, `ux-evaluator` tasks too (brief: page crawl).

**Round 2:** built from the "Not reached" lists and the situations nobody tried (brief: second crawl round). Skip it only when round 1 found nothing major and no situation is left untried. There is never a third round: what is still not reached goes in the report.

**Ids:** give each crawl task a prefix that no other task of the hunt has had, after a `Continue` too: `A1`, `A2`, … for code, `P1`, `P2`, … for pages. Its findings are `A1-1`, `A1-2`, and every later brief and verdict names them so.

**Out:** a findings file per crawl task (`findings.md`, or `UX-REPORT.md` for a page task), its path in `run.md`.

**Limits:** see the table.

**Go on** when every crawl task has answered or is marked "not covered".
