# Lamp 1.11.113

Lamp no longer emails you that customers may be seeing a problem because two people opened a page. A minute now counts as a traffic spike only when it is above your multiple of the usual level and also has at least 30 requests.

- **If you get these emails today.** On a quiet page the usual level can be well under one request a minute, so two requests were enough. They now send nothing. A real flood still emails once, on a quiet page or a busy one, and on a quiet page a rise that keeps climbing emails when it reaches 30 requests in a minute.
- **Where to change the number.** Settings → Notifications → Traffic alerts → **Fewest requests in a minute**, from 1 to 100000. Your saved multiple is kept.
- **The recovery check uses the same minimum.** A few requests no longer hold back a resolution, including a scheduled one.
- **The email says what was counted.** It gives the minute, the number of requests and the usual level, and claims no cause: Lamp counts requests, not people.

A minute under the minimum is not a spike, however far above usual it is. If a smaller number would be a real problem for your page, lower it. If you raise it, the recovery check also reads anything under it as no spike.

### Updating an existing installation

There is nothing to set up: no migration, backfill or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

The update itself sends no email. A page that one of the old alerts left marked as spiking clears after one quiet minute, one with no more than your multiple of the usual requests. A larger rise that starts before that minute counts as the same spike and is not emailed, as before.

### Putting back

Restore signed v1.11.112 on the same installation and stores. Only the code changes, and no stored data changes shape. Reload any Settings page that was left open.

v1.11.112 ignores the minimum, so a few requests to a quiet page email operators and hold a recovery back again. Your saved minimum stays stored until someone saves the traffic multiple in v1.11.112. After that, updating again starts from 30.
