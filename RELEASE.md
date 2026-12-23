# Lamp 1.11.116

Once Lamp is linked to your Business, your agent can load your records and your subscriber list by itself. An update no longer touches your addresses or your DNS.

- **Link, and your agent can bring everything in.** There is no setting to add where Lamp is deployed and no second yes in Lamp. It works the same on a workers.dev address and on your own domain. Loading a subscriber list sends nobody an email, and you can undo it.
- **You can turn it off.** Your Agents page has a new part, Records coming in, with one button. While it is off, Lamp refuses imports and tells your agent who can turn them on and where. An earlier import can still be undone. Pausing your agents, or ending the link, stops imports too. Your own Move in always works.
- **An update leaves your addresses alone.** Updating a Lamp on your own domain could replace the DNS record of your status page when it was a Cloudflare route and the deploy key could not read DNS. An update now reads what serves your addresses, says so and leaves it as it is. If the key cannot read it, the update still goes through and says that.
- **Going back works.** Lamp refused to put the previous version back after a version-only update on a Lamp with secrets. It now puts it back.
- **Uptime's test counts as a success.** Send test in Uptime shows as accepted there and as Test received in Lamp. It opens no draft.
- **Clearer answer for planned work.** When a field is missing, Lamp names it.

### Updating an existing installation

There is no migration, backfill, setting or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers, the lockfile and the `.rer/deploy` folder of the checkout that deployed Lamp.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into that checkout and run:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

This changes the Worker version and nothing else. It works from v1.11.114 and v1.11.115, on a Cloudflare route, on a custom domain and with a key that has no rights on routes or DNS. The standard `rer deploy` also leaves installed addresses alone. It writes one only when you change `LAMP_APP_HOST` or `LAMP_PAGE_HOST`, or newly set `LAMP_PAGE_HOST_ROUTE_ZONE`.

A Lamp that is linked to its Business accepts imports from the Business and its agent as soon as this version serves, unless the owner had turned them off. An owner who does not want that opens the Agents page and turns off Records coming in.

If `RER_IMPORT_DOOR=off` is set on the Worker, it stays, and imports stay closed. An earlier deploy may have written it without anybody asking. The deploy says so. To open imports, set `RER_IMPORT_DOOR=on` in the input file and run the standard `rer deploy`. If Lamp then says that the owner turned imports off, the owner turns them on once on the Agents page.

A route or custom domain you removed yourself is not brought back. Add it to the Worker in Cloudflare under Domains & Routes.

The update writes to no customer.

### Putting back

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

Run it from the same checkout, before you switch its source back. Only the code changes. Imported records and subscribers stay, and no email is caused by going back.

v1.11.115 again needs `RER_IMPORT_DOOR=on` or the owner's yes in Settings before an agent can import. If the owner used the new button, v1.11.115 follows that choice. A standard deploy with v1.11.115 can replace the page's DNS record again, so go back with the command above.
