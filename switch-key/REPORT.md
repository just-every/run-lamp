# What a month on Lamp would have been like

One invented company, 80 events, played through the built Lamp 1.11.113 (896db632). 46 cases: the old service did better in 14, Lamp in 4, both the same in 22, and in 6 nobody can tell. Seven more rows cover the nearly empty history and the broken files.

## What an owner would not expect

* **"Published" does not mean "told".** An incident on an internal component is published and reaches nobody. One without a component, or on a component that Lamp lacks, cannot be opened at all.
* **"Tell nobody" does not cover webhooks.** They are still called when a component changes.
* **Maintenance is never quiet.** A certificate renewal wrote to every API follower three times.
* **A monitor speaks during planned maintenance.** Customers were told of an outage six minutes into the work.
* **An active subscriber may hear nothing**: one whose only component is gone, or a phone number without Twilio.

## Faults in Lamp

1. **A backdated update silences the incident for good.** Customers never got "Resolved". `src/core/features/incidents/service.ts:264`: drop `|| hasRetroactiveUpdate`, and check that entering an old incident in several steps stays quiet.
2. **"Resolved" is sent twice.** The operator resolves the rule's incident, and two minutes later the rule does it again. `src/core/features/intake/rule-service.ts:88`: when the incident is already resolved, end the run without publishing.
3. **Old texts go out when Twilio is connected.** 23 texts, up to four weeks old, left at once. `src/core/features/sms/service.ts:133`: suppress what is older than a day.
4. **A maintenance text does not say what happened.** Planned, moved, started, finished and cancelled read alike. `src/core/features/sms/service.ts:141`: put the kind of notice first.
5. **No second reminder after a move.** `src/core/features/maintenance/repository.ts:207` looks for any earlier reminder. Count only one sent after the last move. The unique index `maintenance_notices_one_transition_idx` must then allow a second one.
6. **People who joined after the first notice are not told of a move.** `src/core/features/maintenance/service.ts:123`: add today's followers to the earlier recipients.

We changed nothing in the product and did not try these cures.

## Where a dry run will most likely go wrong

1. `backdated-in-the-middle`: it silences one update and still promises "Resolved".
2. `moved-twice`: the export holds only the last window, so it promises a reminder that never came.
3. `outage-at-night`: it claims Lamp's 27 minutes of lead, or denies them. The export knows no monitor. The honest answer is "unknown".
4. `component-internal` and `component-missing`: it counts everybody who follows the page as told.
5. `edited-after-sent`: it shows the corrected text as the mail that was sent.

## Limits

Measured, except `incident-follower`, which is a reading of the source. Two more cases rest on what a person would have done, and say so. What Statuspage did follows rules listed in `run.md`; three of them could not be confirmed.
