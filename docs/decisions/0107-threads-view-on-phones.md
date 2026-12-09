# 0107. The Threads view and the drawers fit on phones

- Status: accepted
- Date: 2026-12-09

## Context

[0105](0105-top-bar-on-phones.md) fixed the top bar at 390 px and left two problems. At 390x844:

- The Threads view scrolled sideways (`scrollWidth` 670). Below 900 px the `.app` grid still had a 220 px rail column next to the thread, and the composer's **To** select (long team labels) pushed **Send** off the right edge.
- In the **Needs you** drawer the approval card kept **Open thread …**, **Reject…** and **Approve** on one line, so **Approve** was cut off at the right edge.

## Decision

Below 700 px wide (the same breakpoint as 0105):

- **One column.** The grid drops the rail column and the rail is hidden.
- **The rail opens as a drawer from the left.** The thread header gets a **Threads** button (with a menu icon). It opens a `Drawer` with `side="left"` named "Threads and agents", 340 px wide or 88% of the screen, so the page still shows at the edge. The rail's content (New thread, threads, agents by team) moves into the drawer while it is open, so it is never on the page twice. Picking a thread, **New thread** or an agent closes it. An agent then opens its details drawer. If the window grows to 700 px or more, the drawer closes and the rail is back in its column.
- **The thread header wraps.** Row 1 holds **Threads** on the left and **Flow**, **Metrics** and **Stop** on the right. Row 2 holds the title and agents at full width.
- **The composer wraps.** **To** takes its own row at full width. The message box and **Send** share the next row.
- **Touch targets.** The header buttons, the card actions, the drawer's **Close** and **Send** are at least 44 px tall.
- **Drawers are tighter.** The head and body use 12–16 px padding instead of 20 px.

At every width:

- **Card footers wrap.** `.card-foot` wraps, and the action group keeps to the right (`margin-left: auto`). In a narrow drawer, **Open thread …** sits on its own line above **Reject…** and **Approve**. Wide screens look as before.
- **Every drawer keeps focus inside.** Tab and Shift+Tab cycle within it, matching its `aria-modal="true"`. Before, Tab could leave for the page behind the shade.
- The empty thread says "Pick one under Threads" instead of "on the left", which is wrong on a phone.

The **Threads** button's accessible name is "Threads and agents". It starts with the visible word, has `aria-haspopup="dialog"` and `aria-expanded`, and gets focus back when the drawer closes.

Checked in a browser with `pnpm sandbox:demo` at 390, 820 and 1440 px, and also at 320 px. The page does not scroll sideways in any view (Threads, Tasks, Agents, Database). From 700 px up the Threads view is unchanged.

## Alternatives considered

- **A narrower rail column (for example 120 px) on phones.** Thread titles and agent rows would be unreadable, and the thread would still be too narrow.
- **Rail above the thread, stacked.** The conversation would start below a long list of threads and agents, and the composer would be far from the messages.
- **A view tab "Rail" in the top bar.** The bar has no room left (0105), and the rail goes with the Threads view, not beside it.
- **Slide-in rail without a modal (like the Flow panel).** The Flow panel stays open while you read and write. The rail is something you pick from and close, which is what a modal drawer does. The existing `Drawer` already handles focus, Escape and the shade.

## Consequences

- On phones, switching threads takes two taps (**Threads**, then the thread). The **Needs you** count in the top bar still shows when something waits in another thread.
- The header is about 110 px tall on phones because of its two rows. The title is no longer squeezed next to the buttons.
- All drawers (Needs you, agent details, the rail) now trap Tab. A drawer stacked on another one is not handled specially. That never happens today, because opening an agent from the rail closes the rail first.
- Not done: below 700 px the Tasks and Database views keep their two columns (320 px and 220 px lists) inside the page width. They do not make the page scroll sideways, but they are cramped.
