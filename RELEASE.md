# Lamp 1.11.108

A tool-health check is no longer counted as public-page traffic. A plain GET whose user agent is exactly `Run Edit Run tool health` gets the same answer as before and adds nothing to any traffic counter. Every other request still counts, including a HEAD with that agent, a longer or differently cased agent, browsers, crawlers and other monitors. Responses, caching, stored counter fields, the multiple and the alert path are unchanged.

### Updating an existing installation

Keep rer 0.2.251, the frozen dependencies, bindings, stores, migration ledgers and grants. No migration, binding, backfill or new scope is needed. Counts already stored are kept. A surface whose last seven days included the check keeps those reads in its same-hour baseline, so until they age out a spike needs a little more traffic than it will afterwards. Stored alert state and any pending alert are unchanged and deliver as before.

### Putting back

Restore signed v1.11.107 on the same installation and stores. Counts recorded under 1.11.108 stay as they are; 1.11.107 counts the check again from its first request.
