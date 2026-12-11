# Regressing — what a cycle adds to ticket verification

Verify each ticket with the ticketing skill's flow (ticket template Steps B, B.5 and C). A cycle adds these:

- **Coherence across the cycle:** check that this cycle's tickets work together as a whole, not only that each ticket passes.
- **Intent Fidelity against D and the cycle plan:** add a row for each cycle-plan decision the ticket touches, beside the D IA rows. A ticket can pass its ACs and still drift from D. A departed row without the user's approval keeps the ticket from `verified`: it belongs on the Verify list; one found after the fix is told to the user under Rule 1's notify exception. Carry every partial or departed row into Next Direction and into the next cycle plan's Context. The Final Report lists the deviations that remain.
- **Next Direction:** fill it while verification finds gaps and cycle < cap; the final cycle uses the Final Report instead.
  - **Problems Found:** specific problems or shortcomings in this cycle's output, with evidence.
  - **Root Cause Hypothesis:** why these problems occurred.
  - **Recommended Focus:** what the next cycle should prioritize, and why.
  - A section that reads like a generic TODO list without this cycle's observations is invalid; rewrite it with evidence.
