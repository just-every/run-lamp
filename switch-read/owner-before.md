# Statuspage or Lamp: what our last weeks would have looked like

**Do not switch yet.** Set up as it is today, Lamp would have told our customers less when it mattered and more when we wanted quiet. Most causes can be repaired first.

I replayed all 26 incidents and maintenance windows of the main page (5 October to 4 November) through Lamp's dry run. By my reading, Statuspage did better in 8, 17 came out the same, and 1 cannot be known. Lamp was better in none. The second page's one incident came out the same.

## Where Statuspage did better

- **Three incidents would not have appeared in Lamp, and nobody would have been told:**
  - Legacy reports down (14 October): we removed that component in Lamp.
  - Phone line down (15 October): Lamp refuses an incident without a component.
  - Overnight tasks late (21 October): Background jobs is hidden in Lamp.
- **Quiet notices would not have stayed quiet.** Lamp would have announced the certificate renewal to all Public API followers, including at 06:00 on a Saturday. It would also have announced the start of the database update, and told two webhooks about a small API slowdown.
- **A wrong "completed".** The web app update on 3 November ran 40 minutes over. Lamp would have said it was finished at 22:00, unless someone had extended it in time.
- **Push messages late (19 October).** We never wrote a last update. In Lamp the page would have shown the problem until someone wrote one, in our plan the next morning.
- **Text messages.** Our two SMS subscribers would get nothing, because Lamp has no SMS account connected. The dry run counts them as reached, so its figure of 89% of people told is too high for us.
- **Two email subscribers** follow only Legacy reports or only Background jobs. They would hear nothing.

## Where Lamp did better

- It reminds people the day before maintenance. Statuspage reminded them one hour before.
- One customer is registered twice with the same address. Lamp keeps one record, so they would not get double mail.

## What nobody can tell

- **The API outage on 22 October.** Lamp's automatic check might have spoken before our 03:31 notice; the outage had already begun. We need the check's log.
- Whether messages would have arrived.
- The original dates of the server move. I assumed them.

## Before we switch

1. Bring back Legacy reports and show Background jobs, or accept that nobody hears about them.
2. Connect SMS, or tell those two subscribers.
3. Decide which component to name for general notices such as the phone line.
4. Agree that someone extends maintenance before its planned end, and closes every incident in writing.
5. Accept that "quiet" is not fully quiet in Lamp; I found no setting for this.
6. Rename "Payroll export" to "Payroll & exports" in Lamp.
7. Take a fresh export. Of six older copies, the dry run refused two and accepted four faulty ones without a warning.

Then repeat the dry run and decide.
