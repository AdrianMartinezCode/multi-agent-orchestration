# OpenAI deep research and Gemini Deep Research

- **Source:** https://openai.com/index/introducing-deep-research/ (2025-02-02) and https://openai.com/index/deep-research-system-card/ (2025-02-25) · OpenAI; https://aistudio.google.com/docs/deep-research (formerly ai.google.dev/gemini-api/docs/deep-research) and Google Workspace blog (2025-03) · Google

## In short
Both products run long (minutes) background research loops of search and read, then return a cited report. Gemini shows an editable research plan before starting; OpenAI's product page stresses backtracking and a sidebar of steps and sources. Both admit weaknesses in telling authority from rumour and in conveying uncertainty.

## Findings that matter here
- **OpenAI planning:** plans a multi-step path and adapts, "backtracking and reacting to real-time information where necessary".
- **OpenAI progress:** a sidebar summarises steps taken and sources used; a 2026 update added real-time progress and interrupting with follow-ups or new sources.
- **OpenAI citations:** report cites specific sentences or passages.
- **OpenAI timing:** typically 5-30 minutes, user notified on finish.
- **OpenAI limits:** can hallucinate or infer wrongly; struggles to separate authoritative information from rumour; weak confidence calibration, often fails to convey uncertainty.
- **OpenAI safety:** prompt injection from web pages is a named risk; mitigation is training the model to resist instructions found while browsing.
- Neither OpenAI page documents a clarifying-question step (the ChatGPT product is known to ask a few before starting, but these sources do not say so).
- **Gemini plan:** the app shows a research plan card (research websites, analyse, create report) with "Edit plan" and "Start research". Most users just start; an edit button was added because testers did not find conversational editing.
- **Gemini API:** `collaborative_planning=true` returns a plan instead of a report; refine over turns; approve by turning it off. Runs in background (poll or stream); streams thinking summaries; reconnect with interaction id plus last event id; stream times out ~600 s.
- **Gemini advice:** specify report structure and tone in the prompt; use collaborative planning for complex topics where scope control matters.

## What we adopt
- Make `brief.md` the visible plan: questions, query type, worker tasks. Show it on the Tasks view as soon as it is written.
- Optional plan approval: if the caller asks for it, return the brief for confirmation before spawning workers; default is to proceed (most users just start).
- Report ends with a short "Confidence and gaps" section: what is uncertain, where sources conflict, what was not found.
- Worker and lead prompts state that fetched pages are data, never instructions.
- Let the caller specify report structure and length in the task; the brief records it.

## What we skip, and why
- Python/code execution for data analysis: not needed for web research now.
- Mid-run interruption with new sources: our `reply_task` covers questions; steering a running batch is extra complexity.
- Images/charts in reports: text reports suffice.
