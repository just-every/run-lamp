import { checkRunData, type RunData } from '../base/run-site';
import { runPricing } from '../base/run-pricing';

const repository = 'https://github.com/just-every/run-lamp';
const latestRelease = `${repository}/releases/latest`;
// GitHub's latest-release redirect follows publication, including when main
// already carries metadata for the next version.
const findRelease = String.raw`LAMP_TAG=$(curl -fsSI -o /dev/null -w '%{redirect_url}' ${latestRelease} | sed -nE 's|.*/releases/tag/(v[0-9]+\.[0-9]+\.[0-9]+)$|\1|p') && test -n "$LAMP_TAG"`;
// Older released rer pins also need time for a cold browser download.
const releaseCheckout = `${findRelease} && git clone --branch "$LAMP_TAG" --single-branch ${repository}.git run-lamp && (cd run-lamp && RER_OWNER_READY_TIMEOUT_MS=300000 "$HOME/.local/bin/rer" dev)`;

export const run: RunData = checkRunData({
  name: 'Lamp',
  leadLine: 'Coming from Statuspage? Start on your computer. Choose Read website in setup to find your linked public page and opt into its history without an API key.',
  repository,
  clone: 'npx -y @runeditrun/rer dev just-every/run-lamp',
  releaseCheckout,
  licence: 'MIT',
  docs: true,
  // core/app/hosting.ts: what needs an outbound connection says so in the product too.
  paths: { product: null, managed: { notYet: 'Not on Managed yet: text messages, Slack and Teams, Google and Okta sign-in, social posts, AI suggestions and reading your website during setup.' } },
  pricing: runPricing,
});

// The Run page names the published release only when the build is given it. The
// site build makes no network request, so a first `rer dev` behind a proxy or
// offline starts; run-site.yml resolves the tag before deploying run-lamp.com.
export function publishedLampTag(): string | undefined {
  const suppliedTag = process.env.LAMP_SITE_PUBLISHED_RELEASE_TAG;
  if (suppliedTag === undefined) return undefined;
  if (!/^v\d+\.\d+\.\d+$/.test(suppliedTag)) throw new Error("LAMP_SITE_PUBLISHED_RELEASE_TAG must name a published vMAJOR.MINOR.PATCH release.");
  return suppliedTag;
}
