# Bracken Payments rehearsal

The source was a synthetic set of the JSON bodies Instatus documents for
read-only management GETs. The fixture includes each consecutive page, each
maintenance detail, and an optional public summary. The separate teammate
access review supplies facts missing from the team endpoint. The fixture
README lists endpoints and the defensive source variants. [Fixture](../tests/fixtures/instatus/bracken-payments/README.md)

Lamp offers the signed Business import protocol and the owner's Move in page
over the same parser and native mapping. The agent uploads the UTF-8 JSON
envelope, completes its stepped plan, reviews the exact fingerprint, applies
in bounded steps, and reconciles the completed plan. Each Business action
uses a per-action grant. The owner separately verifies teammate state and
chooses the Lamp role for each approved account. [Move in guide](../docs/moving-in.md#instatus)

| Source | Lamp | Receipt |
| --- | --- | --- |
| Selected page | Project identity and optional old link host | Branding, locale and time zone are destination settings. |
| Components and visual parents | Native components, groups, relative order, descriptions and current states | An archived component or its children under an archived group stay out of the public catalogue. |
| Incidents and updates | Published incident histories with complete source messages, source lifecycle and publication instants | An unpublished incident or history naming an archived component is omitted with its updates. Original creators and HTML-only media or link targets are retained as source metadata. |
| Maintenance list and detail | Native windows, automation switches and historical updates | Window end is derived from the documented duration where needed. Per-window notification options stay in source metadata. |
| Subscribers | Confirmed, approved email subscriptions with existing component selections | Duplicate destinations, unsupported channels and absent consent have a reason per source ID. |
| Team and owner access review | Active Lamp operators with reviewed permissions | Existing matching owner retains the same account. Pending or unverified memberships and unsupported permissions stay out. |

The rehearsal selected Bracken Payments as the destination title. It left
the destination's URL and locale at the local installation's settings. The
existing installation was exported before the move. The dry run and import
read the saved files without an Instatus connection.

| Entity | In | Carried | Reported out |
| --- | ---: | ---: | ---: |
| Source page settings | 1 | 0 | 1 |
| Visual groups | 2 | 2 | 0 |
| Components | 15 | 14 | 1 |
| Incidents | 18 | 16 | 2 |
| Incident updates | 53 | 47 | 6 |
| Maintenance windows | 4 | 4 | 0 |
| Maintenance updates | 10 | 10 | 0 |
| Subscribers | 212 | 205 | 7 |
| Teammates | 12 | 9 | 3 |

In the local owner session, upload and dry run took 3.0 seconds, apply through
public publication took 12.0 seconds, and the repeat review took 2.0 seconds.
The Business test completed upload, dry run, apply, reconciliation, owner and
customer checks, and replay in 10.3 seconds.

The Business test samples a group, component, incident and maintenance window.
It also checks the component preferences of all 205 carried subscribers and
the names and roles of all eight new active members against the source and
owner review. It checks public content and the original incident link signed
out and reconciles native row hashes. The seven subscriber exceptions cover missing consent, an opted-out or deleted
address, unsupported channels and a duplicate. The three teammate exceptions
cover pending, unreviewed and unsupported memberships. Each has a source ID. The repeated upload returns the same job and keeps
native data, public aliases and captured notification work identical. [Business rehearsal test](../tests/e2e/instatus-documented-export.test.mjs)

This proof uses synthetic, documented-format responses and runs entirely on a
local Lamp installation. Real customer exports and hosted cutover remain
separate evidence.
