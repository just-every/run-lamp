import {verifyLampMailDns} from './mail-dns';
import {mailConfiguration} from './mail-config';
import type {ResourcePlan,RevisionInput} from './contract';
const allowed=['MAIL_RECIPIENTS','MAIL_SUBSCRIBE_SITE_KEY','MAIL_FROM','MAIL_RELAY_URL','MAIL_FROM_ADDRESS','MAIL_PROVIDER','MAIL_DKIM_SELECTOR','MAIL_SECONDARY_PROVIDER','MAILGUN_REGION','SES_REGION','SES_CONFIGURATION_SET','SES_EVENT_TOPIC_ARN','SENDGRID_WEBHOOK_PUBLIC_KEY','AI_PROVIDER_URL','AI_PROVIDER_MODEL'];
export async function revisePlan(plan:ResourcePlan,input:RevisionInput,request:typeof fetch=fetch){
 for(const [name,value]of Object.entries(input.publicVariables??{})){
  if(!allowed.includes(name)&&value!==plan.publicVariables[name])throw Error(`Cannot edit initial or assigned setting ${name}`);
  if(typeof value!=='string'||value.length>16384)throw Error('Invalid runtime value');
 }
 const v={...plan.publicVariables};
 for(const name of allowed){const value=input.publicVariables?.[name];if(value===undefined)continue;if(value)v[name]=value;else delete v[name];}
 // Older plans could discard the original selection. Preserve their effective
 // scope until an owner edits it (an explicit empty selection means automatic).
 if(plan.publicVariables.MAIL_PROVIDER==='rer'&&!Object.hasOwn(plan.publicVariables,'MAIL_RECIPIENTS')&&input.publicVariables?.MAIL_RECIPIENTS===undefined)
  v.MAIL_RECIPIENTS=plan.publicVariables.MAIL_SUBSCRIBE_SITE_KEY?'subscribers':'owner';
 const mail=mailConfiguration(v);
 if(mail.dkimSelector)await verifyLampMailDns(mail.from,mail.dkimSelector,request);
 if(mail.provider==='none'){
  const conflicts=input.secretNames.filter(name=>['MAIL_API_KEY','SENDGRID_API_KEY','RESEND_API_KEY','MAIL_PROVIDER_API_KEY','MAIL_ACCOUNT_ID','MAIL_SECONDARY_API_KEY','POSTMARK_ACCOUNT_API_KEY'].includes(name));
  if(conflicts.length)throw Error(`MAIL_PROVIDER=none conflicts with ${conflicts.join(', ')}`);
  plan.optionalSecretNames=plan.optionalSecretNames?.filter(name=>name!=='POSTMARK_ACCOUNT_API_KEY');
 }
 for(const key of ['MAIL_RECIPIENTS','MAIL_SUBSCRIBE_SITE_KEY','MAIL_FROM','MAIL_FROM_ADDRESS','MAIL_RELAY_URL','MAIL_DKIM_SELECTOR'])delete v[key];
 Object.assign(v,mail.publicVariables);
 plan.secretNames=plan.secretNames.filter(name=>!['MAIL_API_KEY','MAIL_PROVIDER_API_KEY','MAIL_SECONDARY_API_KEY','MAILGUN_WEBHOOK_SIGNING_KEY','POSTMARK_WEBHOOK_SECRET','RESEND_WEBHOOK_SECRET','AI_PROVIDER_API_KEY'].includes(name));
 for(const name of [...(mail.secretName?[mail.secretName]:[]),'SUBSCRIBER_TOKEN_SECRET','WEBHOOK_SIGNING_SECRET',...mail.webhookSecrets,...(mail.secondary?['MAIL_SECONDARY_API_KEY']:[]),...(v.AI_PROVIDER_URL?['AI_PROVIDER_API_KEY']:[])])if(!plan.secretNames.includes(name))plan.secretNames.push(name);
 plan.publicVariables=v;
 const optionalSecrets=new Set(plan.optionalSecretNames);
 if(plan.secretNames.includes('MAIL_PHYSICAL_ADDRESS'))optionalSecrets.delete('MAIL_PHYSICAL_ADDRESS');
 else optionalSecrets.add('MAIL_PHYSICAL_ADDRESS');
 plan.optionalSecretNames=[...optionalSecrets];
}
