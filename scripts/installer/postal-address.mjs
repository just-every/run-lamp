import { readSettings, replaceSavedSetting } from '@runeditrun/rer/adapter-settings';
import { join } from 'node:path';
import { privateDirectory, readPrivateFile, writePrivateFile } from '@runeditrun/rer/internal/onboarding/private-files.mjs';
import { savedSetupAnswers } from '@runeditrun/rer/internal/cli/setup-answers.mjs';
import { postalAddressLine } from '@runeditrun/rer/internal/cli/setup-postal-address.mjs';
import { checkAnswerConflict } from '@runeditrun/rer/internal/cli/deploy-answers.mjs';

// Production deploy hides local settings while its hook builds the Worker.
const postalFile = 'deployment-postal-address';
export async function saveSetupPostalAddress({ root, vars, input, store }) {
  const replacement = input?.MAIL_PHYSICAL_ADDRESS;
  if (replacement && replacement !== vars.MAIL_PHYSICAL_ADDRESS) {
    store.addSecrets([replacement]);
    await replaceSavedSetting(root, { file: '.dev.vars' }, 'MAIL_PHYSICAL_ADDRESS', replacement);
    vars.MAIL_PHYSICAL_ADDRESS = replacement;
  }
  const directory = await privateDirectory(root, ['.seed', 'installer']);
  await writePrivateFile(join(directory, postalFile), vars.MAIL_PHYSICAL_ADDRESS ?? '');
}

// Older installations kept this entered value only in private runtime settings.
export async function installedPostalAddress(root) {
  return (await readSettings(root, { file: '.dev.vars' })).values.MAIL_PHYSICAL_ADDRESS;
}

export async function deploymentPostalAddress(root, supplied, answered, companyAddress, installed) {
  // Earlier setups saved the public postal field in the checkout's private answers.
  const previous = await savedSetupAnswers({ root }, { safeKeys: ['MAIL_PHYSICAL_ADDRESS'] });
  const directory = await privateDirectory(root, ['.seed', 'installer']);
  const saved = await readPrivateFile(join(directory, postalFile)).catch(error => {
    if (error.code === 'ENOENT') return previous?.MAIL_PHYSICAL_ADDRESS ?? installed;
    throw error;
  });
  if (answered) {
    checkAnswerConflict('company.address (MAIL_PHYSICAL_ADDRESS)', answered, supplied, postalAddressLine);
    checkAnswerConflict('company.address (MAIL_PHYSICAL_ADDRESS)', answered, saved?.trim() || undefined, postalAddressLine, 'the saved setup address');
    return answered;
  }
  return supplied || saved || (companyAddress && postalAddressLine(companyAddress));
}
