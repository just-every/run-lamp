const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const selector=/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/;

export function mailConfiguration(config:Record<string,unknown>){
 const required=(name:string,pattern?:RegExp)=>{
  const value=config[name];
  if(typeof value!=='string'||!value.trim()||(pattern&&!pattern.test(value.trim())))throw Error(`Invalid or missing ${name}`);
  return value.trim();
 };
 const provider=required('MAIL_PROVIDER',/^(none|rer|resend|sendgrid|mailgun|ses|postmark)$/);
 const scope=config.MAIL_RECIPIENTS;
 if(scope!==undefined&&typeof scope!=='string')throw Error('Invalid MAIL_RECIPIENTS');
 const siteKey=config.MAIL_SUBSCRIBE_SITE_KEY;
 if(siteKey!==undefined&&typeof siteKey!=='string')throw Error('Invalid MAIL_SUBSCRIBE_SITE_KEY');
 const recipients=scope?.trim()||(provider==='rer'?(siteKey?.trim()?'subscribers':'owner'):'any');
 if(!['any','owner','subscribers'].includes(recipients))throw Error('MAIL_RECIPIENTS must be any, owner or subscribers');
 if(recipients==='subscribers'&&provider!=='rer')throw Error('MAIL_RECIPIENTS=subscribers requires MAIL_PROVIDER=rer');
 if(recipients==='owner'&&provider==='none')throw Error('MAIL_RECIPIENTS=owner requires a mail provider');
 const publicVariables:Record<string,string>={MAIL_PROVIDER:provider};
 // An empty selection follows the current sitekey, including after a revision.
 if(scope?.trim()||provider==='rer')publicVariables.MAIL_RECIPIENTS=scope?.trim()??'';
 if(recipients==='subscribers')publicVariables.MAIL_SUBSCRIBE_SITE_KEY=required('MAIL_SUBSCRIBE_SITE_KEY',/^[A-Za-z0-9_-]{1,100}$/);
 if(provider==='none'){
  const sendingInputs=['MAIL_API_KEY','SENDGRID_API_KEY','RESEND_API_KEY','MAIL_PROVIDER_API_KEY','MAIL_ACCOUNT_ID','MAIL_RELAY_URL','MAIL_SECONDARY_PROVIDER','MAIL_SECONDARY_API_KEY','POSTMARK_ACCOUNT_API_KEY'];
  const conflicts=sendingInputs.filter(name=>typeof config[name]==='string'&&config[name].trim());
  if(conflicts.length)throw Error(`MAIL_PROVIDER=none conflicts with ${conflicts.join(', ')}`);
  return {provider,from:'',dkimSelector:undefined,publicVariables,secondary:undefined,webhookSecrets:[] as string[],secretName:undefined};
 }
 const from=required(provider==='rer'?'MAIL_FROM':'MAIL_FROM_ADDRESS',email);
 publicVariables.MAIL_FROM_ADDRESS=from;
 let dkimSelector:string|undefined;
 if(provider==='rer'){
  const relay=required('MAIL_RELAY_URL');
  let url:URL;
  try{url=new URL(relay);}catch{throw Error('MAIL_RELAY_URL must be an HTTPS URL');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('MAIL_RELAY_URL must be HTTPS without credentials, a query or a fragment');
  publicVariables.MAIL_FROM=from;
  publicVariables.MAIL_RELAY_URL=url.toString();
 }else{
  dkimSelector=required('MAIL_DKIM_SELECTOR',selector);
  publicVariables.MAIL_DKIM_SELECTOR=dkimSelector;
 }
 const secondary=config.MAIL_SECONDARY_PROVIDER;
 if(secondary!==undefined&&secondary!==''){
  if(typeof secondary!=='string'||!['resend','sendgrid','mailgun','ses','postmark'].includes(secondary)||secondary===provider||provider==='rer')throw Error('MAIL_SECONDARY_PROVIDER must name a different direct provider');
  publicVariables.MAIL_SECONDARY_PROVIDER=secondary;
 }
 if(config.MAILGUN_REGION){publicVariables.MAILGUN_REGION=required('MAILGUN_REGION',/^(us|eu)$/);}
 if([provider,secondary].includes('ses')){
  publicVariables.SES_REGION=required('SES_REGION',/^[a-z]{2}(?:-gov)?-[a-z]+-\d$/);
  publicVariables.SES_CONFIGURATION_SET=required('SES_CONFIGURATION_SET',/^[A-Za-z0-9_-]{1,64}$/);
  publicVariables.SES_EVENT_TOPIC_ARN=required('SES_EVENT_TOPIC_ARN',/^arn:aws:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]+$/);
 }
 const webhookSecrets=[provider,secondary].includes('mailgun')?['MAILGUN_WEBHOOK_SIGNING_KEY']:[];
 if([provider,secondary].includes('postmark'))webhookSecrets.push('POSTMARK_WEBHOOK_SECRET');
 if([provider,secondary].includes('resend'))webhookSecrets.push('RESEND_WEBHOOK_SECRET');
 return {provider,from,dkimSelector,publicVariables,secondary,webhookSecrets,secretName:provider==='rer'?'MAIL_API_KEY':'MAIL_PROVIDER_API_KEY'};
}
