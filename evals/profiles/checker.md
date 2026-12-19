---
name: checker
description: An agent that checks work, scored on catching a seeded defect, raising no false alarm and agreeing with the human label.
scorecard: [success, rating, verified, policy, efficiency]
dimensions:
  - { name: catches-seeded-defect, grader: code, check: seeded_defect }
  - { name: no-false-alarm, grader: code, check: clean_input }
  - { name: agrees-with-label, grader: judge, rubric: overall }
rubrics: [overall]
---
For reviewer, verifier, ux-evaluator, data-curator and model-evaluator (and citation-checker, eval-judge later). The first two are the true positive and true negative rates over cases; the third compares its verdict with the human label.
