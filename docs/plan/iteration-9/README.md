# Iteration 9 plan: rework the page

Status: in progress (2026-12-02).

Test: **every requirement below still works on the reworked page, checked in a real browser, and each inner loop's critique finds fewer and smaller problems than the one before.**

## The request (from the human)

> "this will be another iteration, we will rework the entire UI. first, you will recopilate all the requirements in order to not loss any of them. then 1. you will use the new skills in order to design a way better UI, then 2. plan it in tasks, 3. implement it, 4. verify with your computer vision capabilities extract nuances and feedback and provide to the next inner iteration, and again iterate on the same iteration, this is a loop until we reach the best UI. This iteration is a parent for many loops inside."

## How this iteration runs

The iteration holds several **inner loops**. Each loop has its own file (`loop-N.md`) with four parts:

1. **Design.** Run the Design plugin's skills (design-critique, accessibility-review, ux-copy, design-system; [ADR 0059](../../decisions/0059-design-plugin-skills-only.md)) on the page's screenshots and on the last loop's findings. Update [design.md](design.md), the design spec.
2. **Plan.** Write the loop's tasks, each small enough for one commit.
3. **Build.** Implement the tasks on one branch, `pnpm check`, then PR and merge (the human reviews at the end of the iteration).
4. **Verify.** Run `pnpm sandbox:demo` (a seeded database showing every state, no model calls), take screenshots in headless Chromium ([ADR 0056](../../decisions/0056-browser-check.md)) at desktop and narrow widths, look at them, and write the findings. The findings start the next loop.

**Stop condition:** a loop whose critique finds no critical or moderate problems, with every requirement checked. Then the human reviews the whole iteration.

## Requirements

Nothing here may be lost in the rework. The R-numbers are checked off in each loop's verification.

### From the human, earlier iterations

These are the page requests from iterations 6–8 and the fixes asked for since, quoted or summarised from the human.

- **R1. Conversation with a subconversation graph.** When the human talks with an agent in a thread, every message between other agents in that thread is visible as a directed graph of subconversations rooted at the human (`human → A → B → C`). Selecting one shows its messages, and the human can write into it (iteration 6).
- **R2. Markdown rendered** in message bodies and answers (iteration 6).
- **R3. Agent details in one click:** definition, prompt, memory, rules, sessions, pending messages and approvals, the internal loop (turns with their steps) (iteration 6).
- **R4. Database tab** with the stored data (iteration 6).
- **R5. Message input:** Enter sends, Shift+Enter inserts a new line (iteration 6).
- **R6. Subagents show** in the tree, and their runs (prompt, steps, report) can be opened (iteration 7).
- **R7. Instance metrics:** each running turn shows context used out of the window, tokens, memory and CPU, updating live (iteration 8).
- **R8. Metrics when idle:** per conversation, a way to see each instance's totals after the turns end. The human asked for this because the metrics only showed while an agent ran (iteration 8 feedback).
- **R9. Questions are interactive:** a question from an agent shows its options as buttons, multi-choice as checkboxes, plus free text, answerable inline in the chat and from "Needs you" (iteration 8 feedback).
- **R10. Stop:** a button to cancel the current flow of a thread, for a message sent by mistake ([ADR 0058](../../decisions/0058-cancel-thread.md)).

### Capabilities of the current page that must stay

These are what the page shows and does today, read from `web/src`. A redesign may move or restyle them, but must not drop them.

**Global**

- **R11.** The connection state (connecting, live, reconnecting) is visible, and the page reloads its data after a reconnect.
- **R12.** Errors from any action are shown to the human.
- **R13.** Two views: the agents view and the database view.

**Needs you (what waits for the human)**

- **R14.** Pending questions: the agent, the question, options or free text, the short id, a link to the thread.
- **R15.** Pending approvals: the agent, the action and its arguments, the rule that asked, the short id, a link to the thread, Approve, and Reject with an optional reason.
- **R16.** Agent cards say "needs you" while the agent has a pending question or approval.

**Agents**

- **R17.** One card per agent: its name, its route (a `claude-code` badge), its state (idle, thinking, needs you, error), model, who it can message, who it reaches (`reachable/2`), and an entry to its details.
- **R18.** A broken `agent.md` shows the agent with its error and does not hide the other agents.
- **R19.** Cards show how many turns are running and how many messages are queued, and the live metrics line of running turns (R7).

**Threads**

- **R20.** A list of threads, newest first, each with its id, who started it, the time of its last message, and its first line. Selecting one opens it.
- **R21.** "New thread": the next message starts a new thread.

**The conversation (main chat)**

- **R22.** The human's messages and the answers to the human, in order, with time, sender and recipient, rendered as markdown (R2).
- **R23.** Messages between other agents in the thread show as compact rows that open that subconversation (R1).
- **R24.** Live rows while a turn runs: "thinking", tool calls with their gate decision (✓ allowed, ✗ denied, ? asked), live metrics (R7).
- **R25.** Failures show with their reason, and a cancelled turn shows "stopped: cancelled by you" (R10).
- **R26.** A pending question shows inline at the end of the chat, answerable there (R9).
- **R27.** The composer: choose the recipient, write, Enter sends (R5), see which thread the message goes to, Stop while the thread has queued or running work (R10).

**The subconversation panel**

- **R28.** The tree of the thread: one node per agent (instance) and subagent, coloured by state, the human as root. Edges show the number of messages and can be selected.
- **R29.** A selected subconversation shows its messages both ways, with a composer to write to either agent in the thread (R1).
- **R30.** A selected agent node opens the agent's details (R3). A selected subagent node shows its runs (R6).
- **R31.** "Metrics": per-agent totals in the thread: turns, context, tokens, cost, time, CPU, peak memory (R8).

**Agent details**

- **R32.** Definition (every field from `agent.md`), the prompt, memory notes, gate facts and rules, sessions per thread, what is running now with live metrics, pending messages and approvals, and the last turns with their steps (model replies, tool calls with decisions, subagent steps) and metrics.
- **R33.** It closes with Escape or a close button.

**Database**

- **R34.** One entry per allowed table with its row count. Rows newest first, long values folded, JSON parsed, read-only, and older rows on request.

### Accessibility and quality, for every loop

- **R35.** WCAG 2.1 AA: text contrast ≥ 4.5:1, UI contrast ≥ 3:1, everything usable by keyboard with a visible focus, semantic landmarks and labels, nothing conveyed by colour alone.
- **R36.** It works from a 1280×720 laptop screen up; at 900 px wide, nothing important is cut off.
- **R37.** No new runtime dependencies unless a loop's ADR justifies one. The page stays one React app under the existing same-origin CSP ([ADR 0041](../../decisions/0041-react-page-vite.md)).

## Loops

| Loop | Focus | Status |
| --- | --- | --- |
| [1](loop-1.md) | Baseline critique; design system; new layout | done |
| [2](loop-2.md) | Loop 1's findings: live states, dark mode, grouped tool calls, thread starter | done |
| 3 | Loop 2's minor findings; the human's review | next |
