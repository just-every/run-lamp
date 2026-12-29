# Lamp 1.11.131

People who follow an incident directly can still receive updates, corrections and the resolution even if you clear every box in **Notify**. Those boxes control page subscribers and connected accounts. Lamp now shows the distinction beside **Publish update** and inside **Notify**.

An owner or admin can resume sending while you write. Lamp labels a pause as the last check and checks again when you return to the draft, reopen it or open **Notify**. If you see **Sending status unknown**, reopen **Notify** to check again. Your text and choices stay in place. You can still publish, so if the update must stay quiet, wait until you know who could hear.

**Send nothing to subscribers** in **Settings → Notifications** covers both audiences while it is on. Resuming skips notices held during the pause. Operator alerts are separate. This release changes the guidance only.

### Updating an existing installation

From v1.11.130 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new version at `/health` on the app host. Reload Lamp and open **Notify** on an existing public incident draft. Check the page channels and the warning about incident followers without publishing. Check the current sending setting in **Settings → Notifications**. A last check can go stale before publication. Keep the existing setting. The v1.11.129 guidance on setting aside pending import approvals still applies.

### Putting back

Return to signed v1.11.130 on the same stores. Keep all later updates, drafts, subscriber choices and settings. Do not restore an old database, replay an import or resend updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` and confirm the latest incident and draft. On v1.11.130 a returning author can see stale advice about a pause. Even when **Notify** says **No one**, direct followers may hear. Check the current setting and account for followers before publishing.

For older installations, v1.11.115 can attempt held notices on return because it does not enforce the pause. Keep delivery isolated and avoid returning to that version with notices waiting.
