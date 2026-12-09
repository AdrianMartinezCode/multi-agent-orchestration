# Workflows research

Question: how should agents and teams in this system get **workflows**: folders of markdown files with a router that sends the model to the right file, possibly nested, attachable to an agent or a team? A workflow has no fixed shape: it may be a sequence of steps, a set of protocols or filters, a router over sub-workflows, or any mix. Example ideas: plan, build, verify; release to prod; book PDF to chapter audio; audiobook to a YouTube playlist; AWS monitoring.

- [report.md](report.md): web research on best practices (researcher task `t_81078295`, $2.07), with [sources.md](sources.md).

Main points: generate routers from frontmatter instead of writing them by hand; keep each router one level deep; validate workflow files at load time; a small engine owning step state, gates and retries is a later option, not a starting point.
