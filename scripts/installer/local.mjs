import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {access,readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {localInstaller} from '@runeditrun/rer/local-installer';
import {readSettings} from '@runeditrun/rer/adapter-settings';
import {writePrivateFile} from '@runeditrun/rer/internal/onboarding/private-files.mjs';
import {ensureChromium} from '@runeditrun/rer/internal/cli/browser-runtime.mjs';
import {commandAdapter as createCommandAdapter} from '@runeditrun/rer/adapter';
import {localPortability} from '@runeditrun/rer/portability';
import {coreMigrationPrefix,pageInitializer} from '../platform-ledger.mjs';
import {nativeOwner} from './bootstrap.mjs';
import {localSignIn} from './signin.mjs';
import {saveSetupPostalAddress} from './postal-address.mjs';
import {lampDeploy} from './deploy.mjs';
import {installerDefaults} from './defaults.mjs';
import {savedSetupAnswers} from '@runeditrun/rer/internal/cli/setup-answers.mjs';
import {companyFirstRun, pageProfileFields} from './first-run.mjs';
import {validateAnswers} from './validation.mjs';
import {localHosts} from './local-hosts.mjs';
import * as model from './ui/seed.mjs';

const exists=path=>access(path).then(()=>true,()=>false);

// Local state from before the rer CLI lived under deploy/.
// Never adopt, move or delete it silently: name the owner's choice instead.
async function legacyState({root}){
 for(const legacy of ['deploy/.wrangler','deploy/.dev.vars']){
  if(await exists(join(root,legacy)))throw Error(`Earlier local Lamp data is at ${legacy}. Keep it by moving deploy/.wrangler to .wrangler and deploy/.dev.vars to .dev.vars, or remove ${legacy} to start fresh, then run setup again.`);
 }
}

// Development silently suppresses mail. Setup and preview execute the
// production artifact and never request mail from a provider.
const environment=(context,extra={})=>({...process.env,...context.env,...context.vars,LAMP_DISABLE_INSPECTOR:'true',WRANGLER_SEND_METRICS:'false',X_LOCAL_EXPLORER:'false',RER_DEV_ORIGIN:context.origin,RER_DEV_KEY:context.devKey,RER_DEV_IDENTITY:context.devLogin?'off':'on',...(context.demo ? {RER_DEMO:'1',RER_DEMO_EXPIRES:context.demo.ends,RER_STATE_DIR:context.demo.state} : {}),...extra});
const listen=context=>String(context.runtimePort??(new URL(context.origin).port||80));
// dev:app applies new migrations, serves Vite and opens the page host once so
// notification links know the page origin.
const vite=async context=>{
 await localHosts(context);
 return ['node',['scripts/dev.mjs','--port',listen(context)],{env:environment(context),timeoutMs:900_000}];
};
const preview=async context=>{
 await localHosts(context);
 return [process.execPath,[fileURLToPath(new URL(import.meta.resolve('@runeditrun/rer/production-runtime')))],{env:{...environment(context),RER_RUNTIME_PORT:listen(context),RER_RUNTIME_HOST:context.runtimePort?'127.0.0.1':new URL(context.origin).hostname.replace(/^\[|\]$/g,''),RER_ORIGIN_KEY:'LAMP_LOCAL_ORIGIN',CLOUDFLARE_INCLUDE_PROCESS_ENV:'false'}}];
};

export const adapter=localInstaller({
 node:'22.20.0',features:{...model.features,hosting:false},
 guard:legacyState,prepare:async context=>{
  await legacyState(context);
  await validateAnswers(context.input,context.store);
  context.companyFirstRun = await companyFirstRun(context.root);
  // The layout is installer data, not a Worker binding. Keep it in the
  // original CLI answers and pass only runtime settings to the dotenv writer.
  const { LAMP_FIRST_RUN, ...settings } = context.input;
  context.setupAnswers = context.input;
  context.firstRunAnswer = LAMP_FIRST_RUN;
  context.input = settings;
  // Earlier installs saved a second origin that Base does not move with --port.
  // Keep one saved authority; auth derives its local origin from that binding.
  const saved=await readSettings(context.root,{file:'.dev.vars'});
  const profileKeys = [...pageProfileFields, 'SETUP_OPERATOR_EMAIL', 'OWNER_DISPLAY_NAME'];
  // rer omits answers that matched the checkout's defaults at setup. The
  // old runtime bindings still hold the actual installed values for those fields.
  const previous = await savedSetupAnswers(context, { safeKeys: profileKeys });
  context.previousProfile = Object.fromEntries(profileKeys.map(key => [key, previous?.[key] ?? saved.values[key]]));
  if(Object.hasOwn(saved.values,'AUTH_ORIGIN')){
   const text=saved.text.replace(/^[\t ]*(?:export[\t ]+)?AUTH_ORIGIN[\t ]*=[^\r\n]*(?:\r?\n|$)/gm,'');
   const cleaned=parseEnv(text);
   if(Object.hasOwn(cleaned,'AUTH_ORIGIN')||Object.entries(saved.values).some(([key,value])=>key!=='AUTH_ORIGIN'&&cleaned[key]!==value))
    throw Error('Could not remove the legacy AUTH_ORIGIN assignment without changing other settings. Remove that assignment from .dev.vars, then run setup again.');
   await writePrivateFile(saved.path,text);
  }
 },
 // Transfers have no setup answers; preserve saved settings and check legacy state.
 prepareData:legacyState,
 secrets:{afterWrite:saveSetupPostalAddress,keepExisting:true,originKey:'LAMP_LOCAL_ORIGIN',values:context=>({LAMP_LOCAL_ORIGIN:context.origin,AUTH_LOCAL:'true'})},
 build:['pnpm',['run','build:app']],
 migrate:context=>['node',['scripts/migrate-local.mjs'],{env:environment(context)}],
 start:preview,owner:nativeOwner,signIn:localSignIn,
});

// This is the archive format's product identity, not the repository identifier
// (scripts/installer/archive-policy.mjs keeps it stable for earlier exports).
// rer export --target remote runs Lamp's hosted archive tool for the deployed
// install (rer adds --remote --environment production --out FILE).
// A RER Managed destination keeps Platform's ledger: core-<file> by hash, plus the
// per-installation page initializer, which seeds data and has no schema file.
const nativeTransfer=localPortability({database:'DB',platformMigrations:{prefix:coreMigrationPrefix,dataOnly:[pageInitializer]},buckets:{SNAPSHOTS:'SNAPSHOTS'},policyModule:new URL('./archive-policy.mjs',import.meta.url),transient:['move-in import custody (resume and undo stay on the original installation)','operator sessions and one-use sign-in links','queued job deliveries in flight','public snapshot cache (rebuilt from D1 and R2)']});
const transfer={
 ...nativeTransfer,
 hostedExport:['node','scripts/export.mjs'],
 async import(context) {
  const restored=await nativeTransfer.import(context);
  context.store.report('Any held subscriber confirmations stay on hold to protect subscriber consent. When email is enabled, use Restore page data → Send confirmation emails to re-confirm them. Subscribers must follow the links themselves.');
  context.store.report('To use a localhost passkey again, run rer setup and then rer dev --host localhost. Open the new private owner link and re-enroll your passkey in Settings → Sign-in.');
  return restored;
 },
};

// Declare installed documents explicitly: the Lobby at / does not link to all
// docs. Read the publishing manifest so new pages enter hydration checks too.
const docs=JSON.parse(await readFile(new URL('../../docs/site.json',import.meta.url),'utf8'));

const deploy = lampDeploy();
export const commandAdapter=createCommandAdapter(adapter,{
 product:model.product.name,
 async dev(context) {
  // A cold download has its own budget before rer checks the owner link in Chromium.
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(5 * 60 * 1000)]);
  await ensureChromium(context.root, context.store, signal);
  return vite(context);
 },
 preview,mailOffSignIn:"rer signin",
 publicPages:['/','/docs',...docs.sections.flatMap(section=>section.pages.map(page=>`/docs/${page.slug}`))],
 devIdentity:{entry:'src/server.dev.ts',output:['dist'],emailLinkTest:'tests/e2e/auth-adoption-journey.test.mjs'},verify:['pnpm',['run','verify:app']],deploy,deployPolicy:deploy.deployPolicy,
 portability:transfer,generatedOutputs:['src/routeTree.gen.ts'],
 site:{entry:'src/site/pages.tsx',output:'dist/site',declaration:'deploy-site.json',config:'vite.site.config.ts'},
 setup:{manifestFile:'rer-setup.json'},browserModule:'scripts/installer/ui/seed.mjs',
 input:{names:{email:'SETUP_OPERATOR_EMAIL',name:'OWNER_DISPLAY_NAME'},defaults:installerDefaults},
});

// rer's installation key rotation (and retired-key reopen) re-keys the Worker its deploy
// kit names lamp-<environment>. An environment deployed under a custom
// LAMP_RESOURCE_PREFIX records another Worker, and the kit refuses that only after rer
// saved the new key pair, which leaves every later deploy refused. There rer reads the
// declaration without INSTALLATION_KEY_PREVIOUS and refuses the change before it saves
// anything; the derived copy lives with Lamp's ignored deployment records.
const root=fileURLToPath(new URL('../../',import.meta.url));
function environmentDeclaration(file){
 const at=process.argv.indexOf('--environment'),environment=at<0?'production':process.argv[at+1]??'';
 if(!/^[a-z][a-z0-9-]{0,39}$/.test(environment))return file;
 let worker;
 try{({worker}=JSON.parse(readFileSync(join(root,'.rer','deploy',`${environment}.json`),'utf8')));}catch{return file;}
 if(typeof worker!=='string'||worker===`lamp-${environment}`)return file;
 const declaration=JSON.parse(readFileSync(join(root,file),'utf8'));
 declaration.secrets=declaration.secrets.filter(item=>item.binding!=='INSTALLATION_KEY_PREVIOUS');
 declaration.$comment=`Rewritten from ${file} by scripts/installer/local.mjs for environment ${environment}, whose Worker is ${worker}: without INSTALLATION_KEY_PREVIOUS, so rer refuses to rotate its installation key. Edit ${file}, not this copy.`;
 const derived=join('.seed','deployment',`${environment}.${file}`),path=join(root,derived),temporary=`${path}.${process.pid}.tmp`;
 mkdirSync(dirname(path),{recursive:true});
 writeFileSync(temporary,JSON.stringify(declaration,null,2)+'\n');
 renameSync(temporary,path);
 return derived;
}

// Read after rer applies --env-file: each provider keeps its actual credential
// mapping for the shared production-auth preflight and hosted-output checks.
Object.defineProperty(commandAdapter, 'deployDeclaration', {
 enumerable: true,
 get: () => process.argv.includes('--demo') ? 'deploy.json'
  : environmentDeclaration(process.env.MAIL_PROVIDER?.trim() === 'rer' ? 'hosted-check-managed.json' : 'hosted-check.json'),
});
