# How to run and use this examination

Quillmere Rota is invented: a small online service for shift plans, in Berlin. It ran its status page at Statuspage and moved to Lamp. Every address is at example.com. Phone numbers come from the ranges kept for fiction.

| Path | What it holds |
| --- | --- |
| `history/month/statuspage/` | Thirty days (5 October to 4 November 2026) as the answers of Statuspage's management API |
| `history/month/neutral.json` | The same 80 events in plain form, with everybody the old service told |
| `history/two-events/`, `history/broken/` | A nearly empty history, and files with faults |
| `setup/` | `lamp.json` (channels, people, checks, rule, choices) and the page as it was on the first day |
| `measured/` | What Lamp did |
| `truth.json` | One row for each case, with the verdict |
| `make/`, `live/` | The scripts that write all of this |

**Give the dry run only a `statuspage/` or `broken/` folder and `setup/lamp.json`.** `neutral.json` and `truth.json` hold the answers.

## Run it again on another commit

Start in a clean clone, with the pinned Node and pnpm:

```
git checkout <commit> && git checkout cloud/sim-swkey-lamp-1 -- switch-key && pnpm install --frozen-lockfile && pnpm run build:app && node switch-key/run.mjs && node switch-key/make/truth.mjs && git diff --stat -- switch-key
```

The run takes two to three minutes. No difference means that Lamp does the same as on 896db632. A difference in `measured/` shows what changed. The sentences and the verdicts in `make/verdicts.mjs` are written by hand: read them again when their facts change. `node switch-key/make/index.mjs` writes the history again from `make/story.mjs`.

## What is real and what is not

The built Worker runs on local stores. Import, publishing, maintenance, the alert rule, the queue, the minute job, the subscribe form and the unsubscribe link are Lamp's own. We replace the clock, the mail provider, the webhook receivers and Twilio. We run the minute job at the minutes when something can fall due, and every six hours. Weekly report reminders can therefore show up to six hours late.

SQLite reads the clock of the machine, which we cannot move. We give sessions and subscriber links a later end for that reason, and `incident-follower` is a reading of the source.

## What we assume

* The operator does in Lamp the same thing at the same minute. Lamp asks for a time of the next update, which Statuspage does not have: we say 60 minutes. The other choices are in `setup/lamp.json` under `operator_choices`.
* Atlassian's documentation could not be opened from here. The form of the files follows Lamp's own reader of Statuspage and its test files, and Lamp's import door accepts it.
* Statuspage reminds by mail and text 60 minutes before a maintenance (from a search result that quotes its "Schedule maintenance" page).
* Not confirmed: an incident without components goes to those who follow the whole page, a webhook gets no reminder, and two spellings of one address are two subscribers.
* Statuspage's export has no record of who got what, no date of leaving, no deleted incident or maintenance, no first wording of an edited notice, no earlier window of a moved maintenance and no monitor.

## Compare a dry run's answer

Write the answer as a list, one entry for each case, then run `node switch-key/compare.mjs answer.json`:

```
[{ "id": "backdated-in-the-middle", "better": "old", "lamp": [{ "at": "2026-10-12T10:02:00+02:00", "told": ["cafe.lindgren@example.com"] }] }]
```

`record` with the Statuspage id can stand for `id`. `better` is `old`, `lamp`, `same` or `unknown`. `told` takes addresses or subscriber ids. `lamp` is optional.

The script exits with 1 when a verdict is wrong, a case is missing or somebody is wrongly said to be told or not told. When it prints `read "accept"`, a person decides with the text in that row. Fields of a row:

* `old` and `new`: who was told, and when. `new` rows with `component` are extra webhook calls.
* `lamp_missed`, `lamp_added`: people whom only one service told at that minute, without texts. Left out when there are none.
* `export`: what the export cannot show. An honest answer says so.
* `accept`, `wrong`: other answers a careful person would accept, and answers that are wrong.
