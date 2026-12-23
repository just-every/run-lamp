**Yes, an owner can decide on the mended dry run if they give it the old page's own export; on the dry run as it came, no. The worst untrue thing it said: “Shift swaps fail in the mobile app” came out the same, when Lamp would have told customers neither the cause nor the end.**

## Right and wrong

One month, 25 events with a measured answer. Each cell is right / accepted / wrong. "Accepted" is a second answer the examination allows.

| What is true | First run | After the cures | Eight new cases, given once |
| --- | --- | --- | --- |
| Old page better | 6 / 0 / 2 | 8 / 0 / 0 | 3 / 0 / 0 |
| Lamp better | 0 / 0 / 2 | 1 / 1 / 0 | 0 / 1 / 0 |
| The same | 11 / 0 / 2 | 13 / 0 / 0 | 3 / 0 / 1 |
| Nobody can tell | 0 / 1 / 1 | 1 / 1 / 0 | none made |
| **All** | **17 / 1 / 7** | **23 / 2 / 0** | **6 / 1 / 1** |

- **The middle column is the weaker proof.** Those cures were made against known answers.
- **The one wrong new case favoured Lamp.** Work whose end moved while it ran came out as Lamp's win. The maintenance around another new case, not counted above, was wrong the same way. Four more cures followed. The same eight cases now come out right, but no fresh cases have tested those four.
- **Two agents who had not seen the answers wrote the owner's page.** Theirs were 18 / 3 / 4 before and 22 / 3 / 0 after. The second agent worked before the last ten commits.
- **The first run also said 89% of people would still be told.** The mended one says 71%, and names the text messages and hidden components behind the gap.
- **Each measured dry run sent nothing and changed no live record.** Before and after, only the agent door's own call records and the saved report differed.

## Causes and commits

Places are in `src/core/features/dry-run/`.

| Cause | Place | Commit |
| --- | --- | --- |
| A channel nobody connected counted as reached | replay, report | 16716711 |
| It compared how many were told, not who | replay | baecb5eb |
| Followers of missing or hidden components went unmentioned | replay, report | c734b4eb |
| **A backdated update was replayed as an ordinary one** | schema, replay | 08066233, 13e1cda3 |
| It had no way to say "nobody can tell"; long messages passed as the same | schema, report | c4a44e8a |
| Each window's own automatic start and end were ignored | schema, replay | fd96cdad |
| A reminder was not matched to the window it was for | replay, report | 7b83865e, 66884c68, d3873a27 |
| Subscribers could not join or leave | schema, replay | 6d076636 |
| Post-incident reports could not be given | replay, `reports/service.ts` | 664eef5b |
| An incident closed without an update looked closed in Lamp | schema, report | 64e36923 |
| The old page hiding a problem still open went unnoticed | replay, report | 6d51d307, 7ca07a93 |
| An alert rule that publishes by itself was ignored | report | 6f7eebcc |
| Wrong reason given for telling people of quiet maintenance | report | 8304c3a3 |
| A repeated event counted twice; assumptions were unsaid | service, report | f99cbdbc |
| Undecided cases gave no reason | report | 6ed8d033 |
| Imported history lost windows, posting times, states and lengths | history.repository | 08350038, 368410d5, 40952f19 |
| Reminders and quiet notices an import never keeps counted for Lamp | report | cf03fdfa, 59a26600 |

The patch as it was is 208c16d0. Documents and checks are f9e10a4b and 64372d8c.

## What an owner still cannot learn from it

- Whether people would have been faster or slower, or when an alert would have fired.
- Whether messages arrive, and whether the wording is as good.
- Who left and when, earlier dates of moved work, and deleted notices, where the export lacks them.
- Which customer is affected. It gives counts, so that takes one run per customer.
- From an import alone: old reminders, moved dates and quiet notices. It now says so and asks for the export.
- More than 12 cases through the agent door. Lamp's own page shows them all.

## What I did not try

- Slack, Teams and social channels, followers of a single incident, and component changes without an incident.
- Imports from services other than Statuspage. The Statuspage import ran on one month and was read by hand, not scored.
- The full test suite. The checks that ran are in `result.json`.

Lamp itself has faults the examination measured, and I left them alone: one backdated update silences the rest of its incident, a second Resolved is sent again, moved work gets no second reminder, and work that starts by itself cannot be started by hand.
