Release verification is separate from ordinary application verification:

```sh
node tests/release/verify.mjs
node tests/release/verify.mjs --from v1.4.0 --evidence /absolute/evidence/directory
```

The default previous tag is the newest tagged release in the declared chain:
`RELEASE.json.previousVersion`, then each `release-history` record's own
`previousVersion`. A release that was recorded but never tagged is passed over,
and the test refuses when no predecessor has a tag. Fetch the release tags
before running (CI must retain Git history and tags). The test builds
isolated previous and current checkouts; it never builds the caller's `dist`.
The current checkout includes tracked working edits. No local installation
configuration, credentials, emitted artifacts or saved state are copied.

One native Worker flow creates populated release state, stops the old runtime,
exports its backup, applies only pending core and owner migrations, then starts
the new emitted Worker against the same D1 and R2 state. It checks the retained
entity graph and blob bytes before exercising sessions, publishing, subscriptions,
import history and a supported full archive restore. Only the outgoing mail
provider is simulated; other network requests fail closed. The application,
Worker runtime, SQL, R2, queues, session/token authority and renderers are real.
Each runtime open lets Miniflare bind port 0. Native HTTP requests use that
listener while Miniflare’s proxy transport restores the stable logical Host
and installation origin before application admission. Upgrade and restore
exercise the original session cookie unchanged; no runtime reuses a port
reserved when the helper was imported. Other native journeys keep each opened
fixture’s transport bindings when pausing and resuming around another fixture.
Initial deployed page settings and an uncertain provider receipt are explicit
test fixtures; ordinary product records and credentials use application doors.
From v1.11.63, the fixture checks that imported email subscribers arrive active
and the import sends no mail. From v1.4.0 through v1.11.62, it checks that import
apply/resume sends no mail, then explicitly sends the invitations before
upgrading. Earlier releases retain their shipped apply/resume behavior.

With `--evidence`, success retains before/after inventories, full before/after
archives, the restored archive, build logs and the source receipt. These contain
synthetic fixture credentials only. Temporary checkouts and runtimes are removed
on success. Failure retains its isolated directory for diagnosis and disposes its
runtimes. Provider delivery, deployed infrastructure and browser interaction are
outside this release upgrade check.

`.github/workflows/release.yml` runs three independent jobs on release tags,
a schedule and manual dispatch. The upgrade job fetches full tag history and runs
`verify:release` from that default previous tag. The other jobs
run the actual standalone browser installer and the README's canonical local
launch journey. The existing Verify ownership job also runs the README journey
on branch pushes and PRs.

To run either installation journey after installing the pinned dependencies and
Playwright Chromium:

```sh
LAMP_RELEASE_JOURNEY=installer node tests/release/installation-journey.mjs
LAMP_RELEASE_JOURNEY=readme node tests/release/installation-journey.mjs
```

Both install rer using the public installer in a temporary home, clone the
public repository and select the candidate revision.
The exact candidate commit is fetched from the calling checkout after the public
clone, so unpublished commits work too. Tracked working changes are copied into
that candidate. They install real
frozen dependencies without sharing node_modules or copying private state.
The README journey runs the README's installer and published-release checkout,
then starts the candidate with the local guide's bare `rer dev` command on an
isolated free port. It checks that the candidate's Run page shows the release
reported by GitHub and offers the same launch command as the README. The installer journey launches
`node scripts/install.mjs --no-open --no-prefill` and approves local installation
in Chromium, opens its exact private entry in a separate app tab, and submits
the native sign-in confirmation. Both consume their private owner entry in memory, create a component,
check authenticated and public pages at 1440 and 390, and verify sign-out.
No mail viewer or captured mailbox is used; native local mail stays suppressed.

`LAMP_RELEASE_EVIDENCE` selects the output directory (default:
`test-results/release-<journey>`). Only failure diagnostics and page screenshots
are saved; outcomes appear in workflow logs. Credential-bearing command output and owner entry
URLs are never printed or saved by these harnesses. All fixture-owned runtimes,
checkouts, installation state and temporary homes are removed on exit. These
journeys require network access to the public repository, installer and package
registries; they do not establish hosted deployment or provider delivery.
