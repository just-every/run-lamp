import {secret as sessionSecret} from '../auth-adoption/runtime.mjs';
import {setupPageSettingsStatement} from '../../scripts/ops-config.mjs';
import test from 'node:test';
import { startMiniflare } from './worker-startup.mjs';
import {packagedRelay} from './helpers/packaged-relay.mjs';
import {readPackagedWorker} from './helpers/packaged-modules.mjs';
import {managedSenderFlow} from './helpers/managed-sender-flow.mjs';
import {openStatusJourney} from './helpers/status-journey.mjs';
import {unstable_splitSqlQuery} from 'wrangler';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,rm,mkdir,writeFile,copyFile,cp} from 'node:fs/promises';
import {createHmac} from 'node:crypto';
import {dirname,join,resolve} from 'node:path';
const require=createRequire(import.meta.url);
const wranglerRequire=createRequire(require.resolve('wrangler'));
const {Miniflare,convertV4MiniflareOptions}=wranglerRequire('miniflare');

// Provider responses exist only in this native-runtime test. No real mail is sent.
test('ACCESS-001 SETUP-002 — a packaged installation refuses missing deploy authority, claims its owner, publishes, survives restart and protects a preview', {timeout:240000}, async t=>{
 const temporary=await mkdtemp(resolve('.lamp-independent-'));
 let runtime;
 try {
  // Use the same production build as every other shard. Deployment stops at
  // missing owner authority before any provider operation or second build.
  const refusal=spawnSync(process.execPath,['scripts/deploy.mjs'],{
   env:{PATH:process.env.PATH,HOME:process.env.HOME,LAMP_PAGE_HOST:'status.lamp.test',LAMP_APP_HOST:'app.lamp.test',
    LAMP_PAGE_NAME:'Independent Lamp',LAMP_PAGE_TAGLINE:'Owner status',LAMP_PAGE_TIMEZONE:'UTC',LAMP_ACCENT_COLOR:'#163C60',
    MAIL_PROVIDER:'resend',MAIL_FROM_ADDRESS:'status@example.test',SESSION_SECRET:sessionSecret,SETUP_TOKEN:'synthetic-owner-claim-secret-'.repeat(2),SETUP_OPERATOR_EMAIL:'owner@example.test',
    MAIL_PROVIDER_API_KEY:'synthetic-provider-key-'.repeat(2),SUBSCRIBER_TOKEN_SECRET:'synthetic-subscriber-key-'.repeat(2),WEBHOOK_SIGNING_SECRET:'synthetic-webhook-key-'.repeat(2),MAIL_DKIM_SELECTOR:'resend'},
   encoding:'utf8',timeout:10000,
  });
  assert.equal(refusal.status,1,'missing deployment authority prevents provisioning');
  assert.match(refusal.stderr,/CLOUDFLARE_/);
  assert.doesNotMatch(refusal.stderr,/synthetic-provider-key/,'diagnostics keep owner inputs private');
  // The declared artifact command consumes a private copy of the one build.
  const candidate=join(temporary,'candidate');
  await mkdir(join(candidate,'scripts/delivery'),{recursive:true});
  for(const directory of ['dist','migrations'])await cp(directory,join(candidate,directory),{recursive:true});
  for(const name of ['edition.json','rer-setup.json','scripts/delivery/rer-entry.template.mjs', 'scripts/delivery/mail-recipients.mjs'])await copyFile(name,join(candidate,name));
  const producer=resolve('scripts/build-delivery-artifact.mjs');
  const packaged=spawnSync(process.execPath,[producer],{cwd:candidate,encoding:'utf8',timeout:30000});
  assert.equal(packaged.status,0,packaged.stderr);
  const artifactPath=packaged.stdout.trim();
  const { artifact, modules } = await readPackagedWorker(artifactPath);
  const raw=new Map(await Promise.all(artifact.assets.map(async item=>[item.payload,await readFile(resolve(dirname(artifactPath),item.payload))])));
  const mail=[];
  const relay = packagedRelay();
  const secret='test-bootstrap-secret-'.repeat(3);
  const bindings={...artifact.deploymentSpec.publicVariables,LAMP_APP_HOST:'127.0.0.1',LAMP_PAGE_HOST:'status.lamp.test',LAMP_QUEUE_SCHEDULED:'1',SETUP_TOKEN:secret,SESSION_SECRET:sessionSecret,SETUP_OPERATOR_EMAIL:'owner@example.test',AUTH_LOCAL:'true',MAIL_PROVIDER:'resend',MAIL_FROM_ADDRESS:'status@example.test',MAIL_PROVIDER_API_KEY:'test-only-provider',SUBSCRIBER_TOKEN_SECRET:'test-subscriber-secret-'.repeat(3),WEBHOOK_SIGNING_SECRET:'test-webhook-secret-'.repeat(3),RER_INSTALLATION_ID:'independent-local'};
  const sqliteClasses = new Set(artifact.deploymentSpec.durableObjectMigrations.flatMap(migration => migration.newSqliteClasses));
  const durableObjects = Object.fromEntries(artifact.deploymentSpec.durableObjects.map(object =>
    [object.binding, { className: object.className, useSQLite: sqliteClasses.has(object.className) }]));
  const runtimeOptions={name:'lamp-independent',modules,compatibilityDate:artifact.deploymentSpec.compatibilityDate,compatibilityFlags:artifact.deploymentSpec.compatibilityFlags,d1Databases:{DB:'lamp-independent-db'},r2Buckets:{SNAPSHOTS:'lamp-independent-snapshots'},durableObjects,queueProducers:{JOBS:'lamp-independent-jobs'},queueConsumers:Object.fromEntries(artifact.deploymentSpec.queueConsumers.map(consumer=>['lamp-independent-jobs',{maxBatchTimeout:0,maxRetries:consumer.maxRetries}])),resourcePersistencePath:join(temporary,'state'),serviceBindings:{ASSETS:async request=>{const asset=artifact.assets.find(asset=>asset.path===new URL(request.url).pathname);return asset?new Response(raw.get(asset.payload),{headers:{'Content-Type':asset.contentType}}):new Response(null,{status:404});}},outboundService:async request=>{assert.equal(new URL(request.url).hostname,'api.resend.com','unexpected external request');mail.push(await request.json());return Response.json({id:'test-only-mail-'+mail.length});}};
  let origin, appPort;
  const startRuntime = (overrides, firstPort, outboundService = runtimeOptions.outboundService) => startMiniflare({
    label: 'independent release Worker',
    firstPort,
    create(port) {
      appPort = port;
      origin = `http://127.0.0.1:${port}`;
      return new Miniflare(convertV4MiniflareOptions({
        ...runtimeOptions, port, outboundService, bindings: { ...bindings, ...overrides, AUTH_ORIGIN: origin },
      }));
    },
  });
  runtime = await startRuntime();
  const db=await runtime.getD1Database('DB');
  for(const migration of artifact.deploymentSpec.migrations)await db.batch(unstable_splitSqlQuery(migration.sql).map(sql=>db.prepare(sql)));
  const request=(path,init={})=>fetch(origin+path,{redirect:'manual',...init,headers:{Origin:origin,...init.headers}});
  const publicRequest=(path,init={})=>runtime.dispatchFetch('https://status.lamp.test'+path,init);
  assert.equal((await request('/health')).status,200);
  assert.equal((await request('/setup/status')).status,409);
  const unsetPage=await publicRequest('/');
  assert.equal(unsetPage.status,503);
  assert.equal((await request('/__dev/outbox')).status,404);
  assert.equal((await publicRequest('/setup/status')).status,404);
  {const anonymous=await request('/api/app/session');assert.equal(anonymous.status,401,await anonymous.text());}
  const owner={email:'owner@example.test',displayName:'Independent owner',pageName:'Independent Lamp',tagline:'Owner-run infrastructure status',timezone:'UTC'};
  const setup={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:secret,displayName:owner.displayName})};
  assert.equal((await request('/auth/bootstrap',{...setup,body:JSON.stringify({token:'wrong',displayName:owner.displayName})})).status,403);
  assert.equal((await publicRequest('/auth/bootstrap',setup)).status,404);
  assert.equal((await request('/auth/bootstrap',{...setup,headers:{...setup.headers,Origin:'https://other.test'}})).status,403);
  // A hosted deployment stores the page settings before the owner claims it, and
  // health hands that page to the Queue after answering. Public availability is independent of owner setup.
  await db.prepare(setupPageSettingsStatement({pageName:owner.pageName,pageTagline:owner.tagline,pageTimezone:owner.timezone,pageHost:'status.lamp.test',mailFromAddress:'status@example.test',pageAccentColor:'#16794C'})).run();
  assert.equal((await request('/health')).status,200);
  assert.equal((await request('/setup/status')).status,409);
  let pendingPage;
  for(let attempt=0;attempt<100&&(pendingPage=await publicRequest('/')).status!==200;attempt++){await pendingPage.body?.cancel();await new Promise(resolve=>setTimeout(resolve,100));}
  assert.equal(pendingPage.status,200,'a configured published page is available before owner claim');
  assert.equal(pendingPage.headers.get('x-lamp-snapshot-retained'),'true');
  assert.ok(pendingPage.headers.get('etag'),'the public page retains its generation validator');
  assert.match(await pendingPage.text(),/Independent Lamp/);
  const created=await request('/auth/bootstrap',setup);
  assert.equal(created.status,303);
  assert.equal(Boolean(created.headers.get('set-cookie')),true);
  assert.equal((await request('/auth/bootstrap',setup)).status,409);
  assert.equal((await request('/setup/status')).status,200);
  assert.equal((await request('/health')).status,200);
  const publicPage=await publicRequest('/');
  assert.equal(publicPage.status,200);
  assert.equal(publicPage.headers.get('set-cookie'),null);
  assert.match(await publicPage.text(),/Independent Lamp/);
  assert.equal((await request('/signin')).status,200);
  assert.equal((await request('/auth/magic-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:owner.email})})).status,202);
  assert.equal(mail.length,1);
  const link=mail[0].text.match(/https?:\/\/[^\s]+/)[0];
  assert.equal((await request(new URL(link).pathname+new URL(link).search,{redirect:'manual'})).status,200);
  const signIn=await request('/auth/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:new URL(link).searchParams.get('token')})});
  assert.equal(signIn.status,303);
  const cookie=signIn.headers.get('set-cookie').split(';')[0];
  assert.equal((await request(new URL(link).pathname+new URL(link).search,{redirect:'manual'})).status,400);
  assert.equal((await request('/api/app/session',{headers:{Cookie:cookie}})).status,200);
  const componentInput={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Owner API',description:'Persistent independent component',groupId:null,internal:false,displayOrder:0,note:''})};
  assert.equal((await request('/api/app/components',componentInput)).status,401,'publication writes require an operator session');
  assert.equal((await request('/api/app/components',{...componentInput,headers:{...componentInput.headers,Cookie:cookie,Origin:'https://other.test'}})).status,403,'publication writes enforce the operator origin');
  const component=await request('/api/app/components',{...componentInput,headers:{...componentInput.headers,Cookie:cookie}});
  assert.equal(component.status,201,await component.text());
  assert.match(await (await publicRequest('/')).text(),/Owner API/);
  await runtime.dispose();
  runtime = undefined;
  runtime = await startRuntime(relay.bindings, appPort, relay.outbound);
  assert.equal((await request('/auth/bootstrap',setup)).status,409,'restart must never reopen bootstrap');
  assert.equal((await request('/api/app/session',{headers:{Cookie:cookie}})).status,200,'real persisted session survives restart');
  assert.match(await (await publicRequest('/')).text(),/Owner API/);
  const logo = await readFile('src/site/lamp/art/lamp-badge-32.png');
  const form = new FormData();
  form.set('logo', new Blob([logo], {type:'image/png'}), 'status.png');
  const branding = await request('/api/app/page-settings/logo', {method:'POST', headers:{Cookie:cookie}, body:form});
  assert.equal(branding.status, 200, await branding.text());
  const publishedLogo = await publicRequest('/assets/logo');
  assert.equal(publishedLogo.status, 200);
  assert.deepEqual(Buffer.from(await publishedLogo.arrayBuffer()), logo, 'queued publication serves the original logo bytes after a cold restart');
  await relay.check({runtime, request, publicRequest, owner:owner.email});
  assert.equal((await request('/api/app/session/signout',{method:'POST',headers:{Cookie:cookie}})).status,204);
  assert.equal((await request('/api/app/session',{headers:{Cookie:cookie}})).status,401);

  await runtime.dispose();runtime=undefined;
  const previewSecret='synthetic-preview-authority', releaseDigest='synthetic-release-identity';
  runtime = await startRuntime({
    RER_PREVIEW_TOKEN: previewSecret, RER_RELEASE_DIGEST: releaseDigest, RER_VERSION_METADATA: { id: 'synthetic-build' },
  }, appPort);
  const preview=(path,headers={})=>runtime.dispatchFetch(origin+path,{headers,redirect:'manual'});
  assert.equal((await preview('/signin')).status,401,'an uninvited preview visitor cannot reach application or assets');
  const assetPath=artifact.assets.find(asset=>asset.path.endsWith('.js')).path;
  assert.equal((await preview(assetPath)).status,401);
  const grant=(digest=releaseDigest,expiresAt=Date.now()+60000)=>{
   const body=Buffer.from(JSON.stringify({releaseDigest:digest,expiresAt})).toString('base64url');
   return body+'.'+createHmac('sha256',previewSecret).update(body).digest('base64url');
  };
  const token=grant(), opened=await preview('/signin?rer_preview_grant='+token);
  assert.equal(opened.status,303);
  const previewCookie=opened.headers.get('set-cookie').split(';')[0];
  assert.equal((await preview('/signin',{Cookie:previewCookie})).status,200);
  assert.equal((await preview(assetPath,{Cookie:previewCookie})).status,200,'a valid grant admits the emitted browser asset');
  assert.equal((await preview('/__rer/release',{Authorization:'Bearer '+previewSecret})).status,200);
  // A preview has no Cron and no queued effects, yet its health hands the page to its own Queue, which rebuilds it for this release.
  assert.equal((await preview('/health',{Cookie:previewCookie})).status,200);
  const previewPointer=async()=>JSON.parse(await (await (await runtime.getR2Bucket('SNAPSHOTS')).get('snapshots/current.json')).text());
  let previewPage;
  for(let attempt=0;attempt<100&&(previewPage=await previewPointer()).releaseIdentity!==releaseDigest;attempt++)await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(previewPage.releaseIdentity,releaseDigest,'a preview rebuilds its stored page for the release it runs');
  assert.equal((await preview('/signin?rer_preview_grant='+grant('another-release'))).status,401,'a different release has no authority');
  assert.equal((await preview('/signin?rer_preview_grant='+grant(releaseDigest,Date.now()-1))).status,401,'expired preview authority stays closed');

  // Packaging refuses private input at its public producer door before bytes
  // can become a distributable artifact. Keep the shared build untouched.
  const unsafe=join(temporary,'unsafe');
  await mkdir(join(unsafe,'dist/server/nested'),{recursive:true});
  await writeFile(join(unsafe,'dist/server/index.js'),'export default {};');
  await writeFile(join(unsafe,'dist/server/nested/.dev.vars'),'PRIVATE=synthetic-fixture-only');
  await mkdir(join(unsafe,'dist/client'),{recursive:true});
  await copyFile('edition.json',join(unsafe,'edition.json'));
  await copyFile('rer-setup.json',join(unsafe,'rer-setup.json'));
  const privateCandidate=spawnSync(process.execPath,[producer],{cwd:unsafe,encoding:'utf8',timeout:30000});
  assert.equal(privateCandidate.status,1,'a credential sidecar never ships');
  assert.match(privateCandidate.stderr,/private|credential/i);

  await runtime.dispose();runtime=undefined;
  const senderEvidence = await managedSenderFlow({ modules, spec: artifact.deploymentSpec, directory: join(temporary, 'managed-sender') });
  t.diagnostic('Management-installed sender consent, previews and rotation ' + JSON.stringify(senderEvidence));
  // Keep the Managed unclaimed state across a cold Worker, then advance only
  // the test clock and exercise the native scheduler and actual R2/DO storage.
 const j = await openStatusJourney({ workerEntry: 'tests/e2e/helpers/automation-clock-worker.ts' });
 try {
  const ferry = await j.component('Synthetic Lamp river crossings');
  await j.visible('/', ferry.name);
  const published = await j.publicResponse('/');
  const generatedAt = published.headers.get('x-lamp-snapshot-generated-at');
  await published.arrayBuffer();
  await j.execute('DELETE FROM oa_bootstrap');
  await j.restart();
  const probe = async label => {
    const response = await j.publicResponse('/');
    const result = { label, status: response.status, generatedAt: response.headers.get('x-lamp-snapshot-generated-at'), retained: response.headers.get('x-lamp-snapshot-retained'), state: response.headers.get('x-lamp-snapshot-state') };
    console.log(JSON.stringify(result));
    assert.equal(result.status, 200, 'a published page remains available before its owner claims it');
    assert.equal(result.retained, 'true');
    const html = await response.text();
    assert.ok(html.includes(ferry.name) && />Working<\/h1>/.test(html));
    return result;
  };
  assert.equal((await probe('unclaimed published page')).generatedAt, generatedAt);
  const later = Date.parse(generatedAt) + 6 * 60_000;
  assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now: later }) })).status, 204);
  assert.equal((await probe('past freshness bound, before scheduler')).generatedAt, generatedAt, 'an idle snapshot never pretends to be fresh');
  await j.tick(later);
  const refreshed = await probe('past freshness bound, after scheduler');
  assert.ok(Date.parse(refreshed.generatedAt) > Date.parse(generatedAt), 'the scheduler refreshes even without a source mutation');
  assert.equal(refreshed.state, null);
  const bucket=await j.runtime.getR2Bucket('SNAPSHOTS');
  await bucket.delete('snapshots/current.json');
  const retained=await j.publicResponse('/');
  console.log(JSON.stringify({label:'primary snapshot unavailable',status:retained.status,generatedAt:retained.headers.get('x-lamp-snapshot-generated-at'),retained:retained.headers.get('x-lamp-snapshot-retained'),state:retained.headers.get('x-lamp-snapshot-state')}));
  assert.equal(retained.status,200);
  assert.equal(retained.headers.get('x-lamp-snapshot-state'),'stale');
  assert.equal(retained.headers.get('x-lamp-snapshot-retained'),'true');
  assert.equal(retained.headers.get('x-lamp-snapshot-generated-at'),refreshed.generatedAt,'an unavailable primary source cannot invent a fresh timestamp');
  const retainedBody=await retained.text();
  assert.ok(retainedBody.includes(ferry.name)&&retainedBody.includes(refreshed.generatedAt),'the retained page identifies its actual generation and keeps the known service facts');
 } finally {await j.close();}
 }finally{await runtime?.dispose();await rm(temporary,{recursive:true,force:true});}
});
