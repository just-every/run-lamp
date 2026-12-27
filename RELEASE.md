# Lamp 1.11.121

When an alert to your operators is interrupted, you now see for each person whether the mail provider accepted it, refused it, or left it unclear. Until now Overview gave one general warning for the whole list, so you could not tell whom to contact.

- **A result for each operator.** Under Overview, then Follow-ups, an interrupted operator alert lists the operators it was meant for, each with their own result. Two open alerts keep separate lists: closing one, or an unclear result in one, changes nothing in the other.
- **A refusal no longer holds up or repeats the rest.** Lamp tries again only for the operator whose mail was refused for now, for example after a 429. Whoever's alert was accepted gets no second one.
- **An alert without a clear answer is sent once.** After a gateway's 502, 504, 520 or 524, version 1.11.120 mailed an operator again and posted the alert in Teams again. Lamp no longer does. With Resend, Lamp asks again under the same key for up to 24 hours, by which Resend recognises the repeat. In exchange, an operator may miss an alert that nobody confirmed. Lamp stops there and tells you.
- **An unclear alert in Teams** is listed in Follow-ups too, with the name of the channel.

**What the results mean**

| Follow-ups says | What to do |
|---|---|
| Provider accepted | Your mail provider took it. That does not prove it reached the inbox. |
| Pending, Marked for retry | Wait. Lamp is still trying. |
| Provider refused, Retries stopped, Attempt failed | Contact this operator another way. |
| Acceptance unconfirmed, No individual result | It may have arrived. Look in your mail provider's log before you contact them. |
| Sending suppressed | Lamp did not send it to this person. |

When you have checked everybody, dismiss the follow-up with a reason. Later alerts go out as usual.

**What Lamp cannot tell you**

- **Two operators with the same name look the same in the list.** An operator who has left, or whose name is an address, shows as "Unnamed recipient" with a number. Compare with the recipients in your mail provider's log.
- **Alerts interrupted before this update** often kept no result for each person. If one operator was refused and another's answer was lost, Lamp cannot tell which was which. It shows both as "No individual result", sends neither again, and leaves the check to you.

### Updating an existing installation

From v1.11.117 to v1.11.120 there is no migration, no new setting and no new dependency. If you are still on v1.11.116 or older, come straight to this version and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you.

The update itself writes to nobody. An operator alert the earlier version was still trying again goes on only where Lamp can tell that it was refused, or where Resend recognises the repeat. The others stop and wait for you in Follow-ups.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, open `/health` on the app host: it names another Worker version than the one you noted. Then open Overview and read Follow-ups.

### Putting back

**First let open alerts finish.** In Follow-ups, wait until every "Operator alert dispatch" is gone or says that automatic attempts have stopped. That usually takes about an hour at most. Write down whom you still have to check: the earlier version does not show results for each operator.

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

**Change only the code and keep the same database.** Do not restore an older copy or a D1 bookmark. That would lose the record of what was sent, and Lamp could send it again.

Going back sends nothing for an alert that has stopped or that you dismissed. Its results and your reasons stay stored, and the results show again when you return to this version. **While you are back on v1.11.120,** a new operator alert without a clear answer can be repeated by email and in Teams, and an interrupted one shows only a general warning. Do not send an unclear alert again to find out: check the provider's log.

Back to v1.11.120, v1.11.119, v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.119 or older, read "Putting back" under the versions in between in `CHANGELOG.md`.
