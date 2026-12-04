# First run and sign-in

## Set up from company answers

An agent can run `rer setup --answers answers.json --non-interactive` from
the Lamp checkout. Save the answers file with permissions `0600`. These
answers publish a public page for Harbor Finch with two services.

```json
{
  "SETUP_OPERATOR_EMAIL": "owner@harborfinch.example",
  "OWNER_DISPLAY_NAME": "Robin Finch",
  "company": {
    "name": "Harbor Finch Status",
    "timeZone": "Europe/London",
    "offers": [{"name": "Dispatch API"}, {"name": "Checkout"}]
  },
  "LAMP_ACCENT_COLOR": "#176B66"
}
```

The company's offers become components in the order supplied. If there are no
offers, Lamp can use the supplied website's hostname as the first component.
To supply your own component names and groups, set `LAMP_FIRST_RUN` to JSON
text such as `{"components":["API"],"groups":[{"name":"Storefront","components":["Checkout"]}]}`.
Lamp marks first run complete when publication succeeds.
Run `rer dev`, check the public page signed out, and open the private owner
entry to reach Overview. The owner keeps their own sign-in and can edit the
page in Settings. A repeated setup keeps an already published installation.

If setup stops after claiming the owner, rerun it with the same answers.
The installer can resume publication even on a hosted preview with schedules
disabled. A native deploy client repeats its authenticated `POST /auth/bootstrap`
with the header `X-Lamp-Resume-First-Run: 1`. For an existing owner the response
is `409 already_initialized`. A verified signed Business claim can also
repeat `POST /auth/owner-claim` with that header while the setup binding
remains active. A retry keeps the layout once publication has started.
Check that `GET /setup/state` returns
`{"state":"claimed"}` before handing over the page.

## Review the page interactively

To choose the website and edit the page in the browser, set `LAMP_FIRST_RUN`
to `"review"` in the answers. Open the owner entry link. Setup reads your website and lets you choose what to call your page and which time zone to use. It keeps your saved time zone, with a suggestion from your browser only when the saved zone is invalid. Search by city to change it. Your page name appears in your workspace, tab and sign-in card; change it in Settings → Page. You can upload a wide logo and a separate optional square icon there, or during setup. Maintenance forms use your chosen local time and link back to that setting. — sd, 2026-11-17.

If your site links to a status page you run on Statuspage, Instatus or Better
Stack, or one that names your site answers at `status.<your domain>`, the card takes that page's own
components and groups from its public feeds instead of guessing them from your
site's menus, and says where they came from. Edit them as one list per group.
**Bring its incident history too**, off unless you choose it, imports the page's
past incidents with their updates and times as resolved history through
[Move in](moving-in.md#from-setup-without-a-key). No one is notified. Subscribers
need the page's API key; move them in later from Settings → Move in.

Lamp reads only public addresses, follows at most five redirects, and runs
nothing from the site. Settings → Page can read the site again later.

The first-run card has two ways in. **Read website** fills the card from your
site. **Skip, I'll fill it in** (shown only before a website has been read or skipped) opens the
same card empty: fill in the page name, tagline, accent colour and components.
Either way, finish with the button at the bottom: **Open Lamp** after Skip, and
**Looks right, open Lamp** after a website was read.

Before you share the address, decide whether the page is ready for readers: while
it is not, turn on [Pre-launch](subscribers-and-notifications.md#before-you-launch)
in Settings → Notifications. It hides every subscribe form, refuses subscriptions
and asks search engines to stay away until you turn it off.

## Set-up order and first check

The public page shows the company's components, so set Lamp up after the tools
whose components it shows, and keep one component for each of them. Lamp does not
probe services: a component's state comes from an operator or from a monitoring
tool you connect in Settings → Connected tools
([alerts](alerts-from-monitoring-tools.md)), which you can do once Lamp is up.

Lamp's first check is the page itself. Open the public page address in a
signed-out window: it shows the overall status and a Components section with
every component you did not hide. A page with no visible components has no
Components section at all, so a missing section means no component is visible.

## Subscriber mail from a Business

A Business gives the tool its sender with `mail.sender`. Write that answer into
the private deploy input file as given (`MAIL_PROVIDER=rer`, `MAIL_FROM`,
`MAIL_RELAY_URL`, `MAIL_SUBSCRIBE_SITE_KEY` and the private `MAIL_API_KEY`) and
run `rer deploy --answers company.json --env-file deploy.env`. The browser
installer takes the same mail settings under **Online mail settings**.
With the relay's sitekey present and no `MAIL_RECIPIENTS`, Lamp deploys
`MAIL_RECIPIENTS=subscribers`: visitors subscribe on the public page and confirm
in the relay's own mail, and every other email goes to the owner only. Without the
sitekey it deploys `owner`. Set `MAIL_RECIPIENTS=owner` to keep mail
owner-only even when the Business supplies a sitekey. For an explicit
`MAIL_RECIPIENTS=subscribers` selection, supply `MAIL_SUBSCRIBE_SITE_KEY`,
the relay's public Turnstile sitekey.
Use the company's published postal address in `company.address`, or set
`MAIL_PHYSICAL_ADDRESS` in the private deploy inputs. Ask for the address once if the site omits it. Lamp includes it
in subscriber updates when the page has no postal line of its own. The relay
adds the unsubscribe footer and header to each update.

Lamp checks the relay every five minutes. On the app host, `GET /health`
reports `subscriberMail` for the configured relay sender. A successful check
that finds the domain still awaiting proof reports `relay-waiting`. Once the
relay accepts subscribers, it reports `relay-ready` and the public page offers
email signup. A failed check, a sender change or proof ten minutes old leaves
the state `relay-unknown` until another successful check. If the Business
proved its domain after your last `mail.sender`, request a fresh answer and
redeploy so the sitekey works on the domain and the connected workers.dev host.
During rotation, Lamp declines signups while the public Worker and the receiving
Worker have different sender settings. Retry from the public page once the
settings agree and the new sender reports `relay-ready`.

**Run the recorder check on an isolated test installation.** Use a fresh
subscriber list and a dedicated recorder inbox. Keep customer traffic,
imports and integrations off this installation throughout the check. Publishing
and resolving an incident can each notify subscribers, including incident
followers. Leave subscriber email unproved if you cannot isolate the run.

1. On the test page, signed out, subscribe the recorder address and complete
   the form’s Cloudflare Turnstile check. Expect HTTP 202 and a prompt to
   look for a confirmation.
2. Open the Confirm link in the relay’s confirmation email to the recorder. Use a recorder address distinct from the owner’s sign-in address.
3. In Settings → Subscribers, check the full list across channels and verify
   the recorder is the only active recipient. It should appear within a minute.
   Stop if anyone else could receive the test update.
4. Select a public component followed by the recorder and publish an incident
   update with Email selected. Check the recorder inbox and the tool’s
   `mail.sends` entry for recipient `subscriber` and outcome `handed_on`.
   Before resolving, recheck that the recorder is still the only eligible
   recipient, including incident followers. If you cannot confirm that, leave
   the incident in the isolated installation and stop.

Report which installation you tested. Keep subscriber email unproved and Lamp's
opening check pending until all four steps pass for the installation being checked.

## Nothing else to set up

In browser review, **Open Lamp** keeps setup open while Lamp publishes your components. If a
component fails, Lamp names it and lets you retry from the same draft.
Setup agents can poll `GET /setup/state` until `state` is `claimed`.
Lamp records that state after the public snapshot includes the setup changes.

Every change republishes your public page. Lamp checks the page and its
subscribe form after each publish and every minute, and a hosted sender with
your mail provider when it changes and daily. Overview shows one line: where the
page is live, when it was published and checked. It turns amber with the fix
when a check fails. **Review page** opens Settings → Page; your deployment address is
the public address unless you add a custom domain.

A verified sender does not mean a message reached an inbox. Local mail is
silently suppressed.

## Sign in

Operators use email sign-in links when email is enabled. For a deployed
installation, request a link from the sign-in page and open it from the same
host. Locally, `rer dev` prints a private one-click owner entry address on the
`RER_OPEN` line of its terminal output.

The hosted owner can also use `rer signin` from the deploying checkout with the
original Cloudflare credentials and environment. It prints a single-use link
without sending email; follow [terminal entry](operators-and-sign-in.md#terminal-entry-for-the-hosted-owner).
When an agent sets up a hosted Lamp through Run Edit Run Business, it takes the
first-owner HTTPS link from the `rer signin` terminal output and passes it only
as `tools[i].sign_in` in `session.report`. Keep the link out of chat and files.
Optional OpenID Connect
through Auth, Google, Microsoft or Okta can be linked and enabled by an owner;
email links remain available. SCIM and role synchronization are not supported.
