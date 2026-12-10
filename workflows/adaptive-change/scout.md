---
name: scout
description: "The scout maps the code the change touches: entry points, flow, files to read"
when: the change is in code the team has not mapped, or touches more than one area
agent: scout
cost: low
---
Task `scout` with one precise question about where and how the change lands. Pass its map to every later step that reads code.
