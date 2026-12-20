# Lamp 1.11.103

In Settings → Move in, select Sorry and choose Check public import before collecting subscriber files. Owners and admins can see whether Lamp still has the public evidence required for subscriber-only review. The check cannot establish consent or compare management records.

Compare saved page and component responses locally with scripts/sorry-compare.mjs. Both responses need an explicit matching page ID. The comparison and subscriber-only review now recognize public child links and uptime summaries that management omits. Review still checks ownership and edits. Staging keeps preferences inactive. Move in still applies the whole source.

### Updating an existing installation

Keep the existing stores, bindings, migration history, grants and policies. No new migrations or dependencies are required from v1.11.102. Keep rer 0.2.251. See docs/moving-in.md for the offline comparison and the separate review and staging steps.

### Putting back

Pause writes and scheduled work. Restore signed v1.11.102 on the same stores. Keep import evidence, existing batches and erasures. Use native batch undo on the original installation to reverse unchanged staged preferences. Leave the public import in place.
