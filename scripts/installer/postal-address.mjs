import { readSettings } from '@runeditrun/rer/adapter-settings';
import { savedSetupAnswers } from '@runeditrun/rer/internal/cli/setup-answers.mjs';
import { postalAddressLine } from '@runeditrun/rer/internal/cli/setup-postal-address.mjs';
import { checkAnswerConflict } from '@runeditrun/rer/internal/cli/deploy-answers.mjs';

export async function deploymentPostalAddress(root, supplied, answered, companyAddress) {
  // Earlier setups saved the public postal field in the checkout's private answers.
  const previous = await savedSetupAnswers({ root }, { safeKeys: ['MAIL_PHYSICAL_ADDRESS'] });
  const saved = previous?.MAIL_PHYSICAL_ADDRESS || (await readSettings(root, { file: '.dev.vars' })).values.MAIL_PHYSICAL_ADDRESS;
  if (answered) {
    checkAnswerConflict('company.address (MAIL_PHYSICAL_ADDRESS)', answered, supplied, postalAddressLine);
    checkAnswerConflict('company.address (MAIL_PHYSICAL_ADDRESS)', answered, saved, postalAddressLine, 'the saved setup address');
    return answered;
  }
  return supplied || saved || (companyAddress && postalAddressLine(companyAddress));
}
