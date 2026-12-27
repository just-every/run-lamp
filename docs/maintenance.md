# Scheduled maintenance

Open **Maintenance** and enter a title, a start and an end in the page time
zone, at least one component, who is affected and what visitors can expect.
Choose **Preview notice** to check the public wording, components, dates and
planned duration before scheduling. The preview follows your edits. It does
not save a window or publish a change.

Check **Auto-start maintenance** and **Auto-complete maintenance** on each
window. With both on, Lamp starts and finishes the work at the planned times
without the app open. With either off, the operator handles that step.

While it is in progress, maintenance claims **Under maintenance** for its
attached components. The public component state still reflects the most severe
claim from an incident, maintenance or standing operator status.

You can reschedule or cancel a scheduled window from its controls. A change tells
the subscribers already notified about that maintenance and everyone who follows its
components now; a cancellation tells those already notified. Under **Change dates**
you can also turn its **Auto-start** and **Auto-complete maintenance** off or on;
saving only these tells nobody.
Scheduled, rescheduled, started, completed and canceled notices
appear in the Atom feed. Notices remain with their maintenance record and appear
in public history when the window is completed or canceled.

If work begins early, choose **Start maintenance** on its row. Subscribers hear once that it is in progress; the automatic start and any reminder then stay away. The planned end does not move.

Before work starts, use **Change dates** to revise the plan. Once it starts,
choose **Extend window** and enter a later end. The start stays fixed.
Update the impact if the follow-up work changes what visitors will notice.
**Preview notice** shows the proposed window alongside the previous end.
**Cancel changes** discards the edit and leaves the window in place.

If automatic completion is on, extend before the end or Lamp will mark the
work complete at that time. If it is still in progress 15 minutes past the
estimate, visitors see **Running longer than planned**. You can extend again.
If you finish early, choose **Complete maintenance** to record the finish.
A connected agent can also start scheduled maintenance, extend maintenance
in progress and complete it, under your company's policy.

When you change the dates or reinstate a cancelled window, the form tells you if the title still names a time or day that is no longer the start or end. Lamp sends the title as you wrote it, so correct it in the same form.

When work is over in fact and still open in Lamp, for example because you switched off its automatic start and end while another status page spoke for you, use **Close without telling anybody**. It appears once the planned end has passed. The page and its history then show the work as completed, and nobody gets a notice. Lamp refuses to turn the automatic start of such work on again, because that would announce it late.

Cancelling asks you to confirm that previous subscribers will receive a cancellation notice; you can add a reason for customers. Use **Reinstate maintenance** on a cancelled window to restore it, reviewing its dates first. Subscribers receive a change notice, and the same window keeps its history and automatic start and completion choices. Reminders go out 24 hours before work starts; if you announce or change the work within that time, that notice replaces the reminder. Work that you move after its reminder gets another one 24 hours before its new start. Customer notices show who is affected and the impact on separate lines.

## Hand over a window

Open **Window history** on the maintenance row. For a visitor's view, open
the maintenance link on the status page or find completed work under
**History**. Read from the bottom up to follow the original announcement,
revised plan, start, extensions and completion. Each entry keeps the wording
used at the time. A title change appears on the entry that made it. An
extension gives the previous and new end. An update can change the wording
without moving the window. Completion quotes the earlier impact notice so
you can see what visitors were told during the work.

The scheduled window is the latest plan. **Recorded work** measures the time
between the recorded start and completion. The interval **after scheduled
start** in History uses the planned start, so it can differ. Neither duration
measures downtime. When clocks change, check the UTC offset beside each
time. The duration includes a repeated hour and excludes a skipped one.

Older entries can say **Window at announcement unavailable** when the
original dates were never saved. Their wording remains visible. **Completion
time unconfirmed** means the planned end alone cannot establish when work
finished. Without a recorded start and finish, Lamp leaves out the work
duration.

<!-- Run Edit Run fleet, 2026-11-17: maintenance cancellation, reinstatement and notice timing. -->

## Subscriber notices and delivery checks

By default, Lamp sends notices to matching confirmed subscribers when you
schedule maintenance, 24 hours before it starts, when it starts and when it
completes. When you change or reinstate a window, the subscribers already
notified about it and everyone who follows its components by then hear it once.
Cancellations, and extensions by a connected agent, notify the subscribers
already notified about that window. Imported maintenance history does not replay these notices; planned work you bring in
from another status page gets its reminder, start and completion from Lamp.
A text message says first what happened, for example "Maintenance rescheduled",
because a long wording is cut to fit the text.

A connected agent cannot send texts. When it schedules work, the work's row says
how many text message customers will not hear about it. **Text these customers**
sends them the latest notice and includes them in every later one.

The Slack or Teams channel you connect for your own team receives incident updates,
not planned work. Post the start and end there yourself.

With email off, Lamp cannot send email notices or reminders. The maintenance
form shows whether an active subscriber on an available non-email channel can
receive the 24-hour reminder. If no such subscriber follows a selected
component, there is no eligible reminder recipient. A window published only to
protected pages sends no reminder to public subscribers.

A new Cloudflare deployment can serve requests for many minutes before its
scheduled trigger starts. Lamp does not wait for it: each operator change sends
its notice right after it is saved, and while the trigger has not run for three
minutes, ordinary visits to the public page or the operator app (at most every
20 seconds per Worker) also start due windows, finish them and send their
notices. Once the trigger runs, it does this work every minute. Both paths
share the same claims, so no subscriber gets the same notice twice.

Open **Subscribers → Delivery log** to check the window's `SCH-` reference, title and notice
kind, such as scheduled, reminder, started or completed. The CSV export includes
these maintenance details and the provider-accepted timestamp too. **Accepted
by SendGrid** or **Accepted by Resend** and that timestamp mean the provider
accepted the send; they do not prove inbox arrival. Signed provider receipts can
report delivered, bounced or complained. For a real end-to-end check, also
check the subscriber's mailbox. See [notification delivery outcomes](subscribers-and-notifications.md).
