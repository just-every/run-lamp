# Lamp 1.11.120

One status update stays one message when a service takes it and its answer gets lost. Until now Lamp could send the same update to a subscriber up to six times. In exchange, a subscriber may now miss a message that nobody confirmed. Lamp says so and tells you where to look.

- **One update, one message.** Slack, Teams, X, Postmark, Mailgun or Amazon SES may have taken a message although no clear answer came back. Lamp now sends it once, and the log says that it may have arrived. The same holds when Lamp cannot save what became of a message.
- **The all-clear gets through.** On X, a post without a clear answer held back every later post of that incident. With Managed email, a first message whose record was lost did the same. Later updates now go out.
- **Every operator gets the alert.** One address that failed used to stop the alert for those after it. Alerts are still sent again after a gateway error: a second copy is better than none.
- **Links that arrive work.** A sign-in or email-change link stays valid when your mail service did not confirm the mail, or Lamp could not save that it left. A clear refusal still ends the link.
- **People who sign up are told to look in their inbox** when the answer to their confirmation email was lost. Until now they saw an error. When you or your agent add a subscriber, Lamp says that the confirmation may have arrived.
- **Resend with a second provider:** an unclear answer no longer hands the mail to the second provider, which could not know about the first copy. Lamp asks Resend again under the same key.

**What Lamp still sends again:** after 429, and after most server errors such as 500 and 503. SendGrid, Managed email, Slack and Twilio give less certain answers, so there Lamp repeats fewer of them. A subscriber's own webhook is repeated after any failure, always with the same `webhook-id`. The table is under "When an answer is lost" in `docs/subscribers-and-notifications.md`.

**To check a message nobody confirmed,** open Subscribers, then Delivery log, and choose Failed. The reason says that it may have arrived. Look in your mail service's log, the Slack or Teams channel, the social account or the Twilio message log. If it is not there, tell the person another way or publish the next update. Your agent reads unclear emails and posts to a subscriber's Slack address as `uncertain`. With Resend, an email still unclear after every repeat counts as failed.

**What Lamp cannot promise:** it takes 502, 504, 520 and 524 as a gateway's answer. A gateway that answers in another way can still lead to a repeated message.

### Updating an existing installation

From v1.11.117, v1.11.118 and v1.11.119 there is no migration, no new setting and no new dependency. If you are still on v1.11.116 or older, come straight to this version and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you.

The update itself writes to nobody. A message the earlier version was still trying again goes on being tried, so it can go out once more. A post on X that waited behind one without a clear answer goes out if it is less than two hours old. An older one closes as not sent.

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

To see that it worked, open `/health` on the app host: it names another Worker version than the one you noted.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Only the code changes, and no message is caused by going back. What this version closed without a clear answer stays closed. The earlier version shows such texts as queued, but does not send them again.

**After going back,** a lost answer can lead to repeated messages again, and a post on X without a clear answer holds back the later posts of its incident.

Back to v1.11.119, v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.118 or older, read "Putting back" under the versions in between in `CHANGELOG.md`.
