import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deploymentConfig} from '../ops-config.mjs';
import {claimDeploymentOwner} from './deploy-owner.mjs';
import {pageDefaults} from './defaults.mjs';

// Lamp serves two hostnames (the operator app and the public page), and on
// workers.dev that is two Workers. Base deploy-kit deploys one Worker with one
// origin, so `rer deploy` drives Lamp's own Cloudflare pipeline (DIVERGENCE.md).
export function lampDeploy(){
 return async({root,options,store,signal,operationToken,input={}})=>{
  // rer passes the saved manifest answers to its deploy hook. Only these
  // product fields travel from local setup into the hosted initialization.
  const fields = ['SETUP_OPERATOR_EMAIL', 'OWNER_DISPLAY_NAME', ...Object.keys(pageDefaults), 'LAMP_FIRST_RUN'];
  const answers = Object.fromEntries(fields.filter(name => typeof input[name] === 'string').map(name => [name, input[name]]));
  // Setup always saves its owner email. A deploy without saved setup still
  // needs explicit page settings; a configured checkout can recover defaults.
  const env = {...(answers.SETUP_OPERATOR_EMAIL ? pageDefaults : {}), ...answers, ...process.env};
  if (options.ownerName !== undefined) env.OWNER_DISPLAY_NAME = input.OWNER_DISPLAY_NAME;
  const environment=options.environment??'production';
  if(!options.dryRun && process.env.LAMP_RESOURCE_PREFIX?.trim() && process.env.LAMP_RESOURCE_PREFIX.trim()!==`lamp-${environment}`)throw Error('LAMP_RESOURCE_PREFIX cannot be combined with the deploy owner claim; remove it and name this copy with --environment instead.');
  const temporary=await mkdtemp(join(tmpdir(),'lamp-deploy-'));
  const resultFile=join(temporary,'result.json');
  try{
   const args=['run','deploy:cloudflare','--','--environment',environment,'--result-file',resultFile,...(options.dryRun?['--dry-run']:[])];
   // `rer deploy --rotate-secret NAME` hands a fresh value for NAME; the pipeline keeps
   // every secret the Worker holds unless it is named for replacement.
   await store.run(options.dryRun?'Validating the Lamp deployment locally':'Deploying Lamp to Cloudflare','pnpm',args,{cwd:root,signal,env:{...env,RER_LOCAL_OPERATION:operationToken,RER_ROTATE_SECRETS:options.rotateSecret??''}});
   if(options.dryRun){store.report('deploy: dry run complete; no deployment occurred and no provider request was made.');return {dryRun:true,deployed:false};}
   const deployed=JSON.parse(await readFile(resultFile,'utf8'));
   const config=deploymentConfig(env,environment);
   // Claim in the hook process so rer can observe the real bootstrap response
   // and link dependencies while the installation's setup token is available.
   const owner = await claimDeploymentOwner(deployed.origin, config, deployed.firstRunReview, signal);
   return {...deployed,owner};
  }finally{await rm(temporary,{recursive:true,force:true});}
 };
}
