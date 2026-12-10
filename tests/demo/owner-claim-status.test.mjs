import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, randomBytes, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withOwnerClaimStatus } from '@runeditrun/rer/internal/modules/demo/owner-claim-status.mjs';
import { ownerSigninDigest } from '@runeditrun/rer/internal/modules/operator-auth/owner-signin-grant.mjs';
import { database, load } from '../operator-readiness/runtime.mjs';
import { openSnapshotCacheRuntime } from '../e2e/snapshot-cache-runtime.mjs';
import { deploymentConfig, pageDeploymentBindingsStatement, renderWranglerToml, resourceNames, setupPageSettingsStatement, stageFirstRunStatement } from '../../scripts/ops-config.mjs';

const json64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
test('ordinary host configuration carries public Business trust into a read-only native owner verification', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'lamp-owner-status-'));
 const storage = await database(directory), cache = await openSnapshotCacheRuntime(directory);
 try {
  const { createApp } = await load('src/core/app/server.ts');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const issuer = 'https://business.example.com', origin = 'https://admin.example.com', kid = 'business', installationId = randomUUID();
  const inputs = { LAMP_PAGE_HOST: 'status.example.com', LAMP_APP_HOST: 'admin.example.com',
   LAMP_PAGE_NAME: 'Acme', LAMP_PAGE_TAGLINE: 'Service status', LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#123456',
   SETUP_OPERATOR_EMAIL: 'owner@example.com', OWNER_DISPLAY_NAME: 'Acme Owner', MAIL_PROVIDER: 'resend', MAIL_FROM_ADDRESS: 'status@example.com', MAIL_DKIM_SELECTOR: 'mail',
   SESSION_SECRET: randomUUID()+randomUUID(), INSTALLATION_KEY: randomBytes(32).toString('hex'), SETUP_TOKEN: randomUUID()+randomUUID(),
   MAIL_PROVIDER_API_KEY: randomUUID()+randomUUID(), SUBSCRIBER_TOKEN_SECRET: randomUUID()+randomUUID(), WEBHOOK_SIGNING_SECRET: randomUUID()+randomUUID(),
   RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: origin,
   RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey.export({ format: 'jwk' }) }), RER_IMPORT_DOOR: 'on' };
  const config = deploymentConfig(inputs);
  const generated = renderWranglerToml(config, { ...resourceNames('production'), databaseId: randomUUID() });
  const vars = Object.fromEntries([...generated.matchAll(/^([A-Z][A-Z0-9_]*) = (".*")$/gm)].map(([, key, value])=>[key,JSON.parse(value)]));
  assert.equal(generated.includes(inputs.SETUP_TOKEN), false);
  assert.equal(generated.includes(inputs.SESSION_SECRET), false);
  assert.throws(()=>deploymentConfig({...inputs,RER_OWNER_CLAIM_APP_ORIGIN:'https://other.example.com'}));
  assert.throws(()=>deploymentConfig({...inputs,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify({[kid]:privateKey.export({format:'jwk'})})}));
  const standalone={...inputs};for(const key of Object.keys(standalone))if(key.startsWith('RER_'))delete standalone[key];
  assert.equal(deploymentConfig(standalone).importDoor,undefined);
  const env = { ...vars, MAIL_PROVIDER:'none', SESSION_SECRET:inputs.SESSION_SECRET, SETUP_TOKEN:inputs.SETUP_TOKEN,
   DB:storage.db, SNAPSHOT_CACHE:cache.namespace, SNAPSHOTS:storage.bucket };
  const { app, services }=createApp(env);
  const worker = withOwnerClaimStatus({ fetch: (request, bindings) => app.fetch(request, bindings) });
 const call=(path,init={})=>worker.fetch(new Request(origin+path,{...init,headers:{Host:new URL(origin).host,Origin:origin,'CF-Connecting-IP':'192.0.2.1',...init.headers}}),env);
  const grant=(patch={},key=privateKey)=>{
   const now=Math.floor(Date.now()/1000),payload={v:1,iss:issuer,aud:origin,installationId,email:inputs.SETUP_OPERATOR_EMAIL,jti:randomUUID(),iat:now,exp:now+120,action:'owner-claim-status',...patch};
   const input=`${json64({alg:'ES256',typ:'rer-import-grant+jwt',kid})}.${json64(payload)}`;
   return {jti:payload.jti,token:`${input}.${sign('sha256',Buffer.from(input),{key,dsaEncoding:'ieee-p1363'}).toString('base64url')}`};
  };
  const path='/api/rer/owner-claim-status';
  const read=(g=grant(),body='{}')=>call(path,{method:'POST',headers:{Authorization:`Bearer ${g.token}`,'Content-Type':'application/json'},body});
  const unpaired={...env,RER_OWNER_CLAIM_PUBLIC_KEYS:undefined};
  assert.equal((await createApp(unpaired).app.request(origin+path,{method:'POST',body:'{}'},unpaired)).status,404);
  const wrongMethod=await call(path);
  assert.equal(wrongMethod.status,405);assert.equal(wrongMethod.headers.get('allow'),'POST');
  assert.equal((await call(path,{method:'POST',body:'{}'})).status,401);
  assert.equal((await read(grant(),'{"unexpected":true}')).status,400);
  assert.equal((await read()).status,409,'trust alone cannot establish a native owner');
  assert.equal((await storage.db.prepare('SELECT COUNT(*) AS n FROM ik_door_settings').first()).n,0,'read creates no settings');
  const bootstrap=await call('/auth/bootstrap',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:inputs.SETUP_TOKEN,displayName:'Acme Owner'})});
  assert.equal(bootstrap.status,303);
  const cookie=bootstrap.headers.get('set-cookie').split(';')[0];
  const g=grant(),response=await read(g),body=await response.json();
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual([body.installationId,body.appOrigin,body.email,body.challenge],[installationId,origin,inputs.SETUP_OPERATOR_EMAIL,g.jti]);
  assert.equal(body.owner.role,'owner');assert.equal(body.importDoor.enabled,true);
  assert.deepEqual(body.deployment,{sourceSha:null,fingerprint:null,versionId:null});
  assert.deepEqual(await (await read(g)).json(),body,'read grants remain repeatable');
  for(const patch of [{action:'cutover-status'},{installationId:randomUUID()},{email:'other@example.com'},{aud:'https://other.example.com'},{exp:0},{namespace:'statuspage'}])assert.equal((await read(grant(patch))).status,403);
  assert.equal((await read(grant({},generateKeyPairSync('ec',{namedCurve:'P-256'}).privateKey))).status,403);
  const settings=await call('/api/app/import-door/settings',{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({enabled:false})});
  assert.equal(settings.status,200);
  assert.equal((await (await read()).json()).importDoor.enabled,false,'a disabled import choice is retained');
  const otherEnv={...env,SETUP_OPERATOR_EMAIL:'other@example.com'};
  assert.equal((await createApp(otherEnv).app.fetch(new Request(origin+'/api/rer/owner-claim-status',{method:'POST',headers:{Host:new URL(origin).host,Authorization:`Bearer ${grant({email:'other@example.com'}).token}`,'Content-Type':'application/json'},body:'{}'}),otherEnv)).status,403,'a changed bootstrap email cannot authorize a Business grant');
  async function ownerGrant() {
    const token=randomBytes(32).toString('base64url'), now=Date.now();
    await storage.db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
      SELECT ?,?,id,version,?,? FROM lamp_sign_in_owner`)
      .bind(randomUUID(),await ownerSigninDigest(token),now,now+60_000).run();
    return token;
  }
  const post=(path, data, session)=>call(path,{method:'POST',headers:{...(session?{Cookie:session}:{}),'Content-Type':'application/json'},body:JSON.stringify(data)});
  // A preview has no scheduler. Its installer can resume a failed publication without
  // asking for an owner's session or interrupting the owner's independent sign-in.
  await storage.db.batch([
    storage.db.prepare(setupPageSettingsStatement(config)),
    storage.db.prepare(stageFirstRunStatement({ components: ['Ticketing'] })),
    storage.db.prepare("CREATE TRIGGER hold_ticketing BEFORE INSERT ON components BEGIN SELECT RAISE(ABORT,'test interruption'); END"),
  ]);
  const retry = token => call('/auth/bootstrap', {method:'POST',
    headers: {'Content-Type':'application/json', 'X-Lamp-Resume-First-Run':'1'},
    body: JSON.stringify({token, displayName:'Acme Owner'})});
  assert.equal((await retry(inputs.SETUP_TOKEN)).status, 503);
  const terminal=await post('/auth/owner-signin',{token:await ownerGrant()});
  assert.equal(terminal.status,303);
  const ownerCookie=terminal.headers.get('set-cookie').split(';')[0], email='new-owner@example.com';
  assert.equal(await services.overview.live.firstRunComplete(),false);
  await storage.db.prepare('DROP TRIGGER hold_ticketing').run();
  assert.equal((await retry(randomUUID())).status,403);
  assert.equal(await services.overview.live.firstRunComplete(),false);
  const resumed=await retry(inputs.SETUP_TOKEN);
  assert.equal(resumed.status,409);
  assert.equal((await resumed.json()).error,'already_initialized');
  assert.equal(resumed.headers.has('Set-Cookie'),false);
  assert.equal(await services.overview.live.firstRunComplete(),true);
  assert.deepEqual((await storage.db.prepare('SELECT name FROM components').all()).results,[{name:'Ticketing'}]);
  const earlier=await ownerGrant();
  const edited=await post('/auth/owner-profile',{email,displayName:'New Owner Name',revokeAccess:false},ownerCookie);
  assert.equal(edited.status,202);
  assert.equal((await read()).status,200,'the original email still authorizes a Business grant before confirmation');
  const approve=(token,session)=>post('/auth/owner-signin',{token,confirmEmailChange:'1'},session);
  assert.equal((await approve(earlier,ownerCookie)).status,400,'a grant minted before staging cannot confirm');
  const token=await ownerGrant();
  assert.equal((await approve(token,cookie)).status,400,'a different Owner session cannot confirm');
  const confirmed=await approve(token,ownerCookie);
  assert.equal(confirmed.status,200);
  assert.equal((await confirmed.json()).notice,'none');
  assert.equal((await approve(token,ownerCookie)).status,400,'the one-time grant is consumed by confirmation');
  assert.equal((await read()).status,403,'the original email no longer authorizes a Business grant');
  const updatedGrant=grant({email});
  const updatedStatus=await read(updatedGrant);
  assert.equal(updatedStatus.status,200);
  assert.equal((await updatedStatus.json()).owner.id,body.owner.id,'the current grant names the same stored owner');
  const revoke=await call('/api/app/import-door/settings',{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({enabled:false,revokedKids:[kid]})});
  assert.equal(revoke.status,200);
  assert.equal((await read(updatedGrant)).status,403,'permanent-key revocation applies to ownership reads');
  assert.equal((await call('/api/rer/owner-claim-status')).status,405);
 } finally { await cache.dispose();await storage.runtime.dispose();await rm(directory,{recursive:true,force:true}); }
});

// Page host route mode (Cloudflare for SaaS): rendering, refusals and the stored hostname following the binding.
const routeInputs = { LAMP_PAGE_HOST: 'status.example.org', LAMP_APP_HOST: 'app.lamp-provider.test', LAMP_PAGE_NAME: 'Acme', LAMP_PAGE_TAGLINE: 'Service status', LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#123456',
 SETUP_OPERATOR_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'resend', MAIL_FROM_ADDRESS: 'status@example.test', MAIL_DKIM_SELECTOR: 'mail',
 SESSION_SECRET: randomUUID()+randomUUID(), INSTALLATION_KEY: randomBytes(32).toString('hex'), SETUP_TOKEN: randomUUID()+randomUUID(),
 MAIL_PROVIDER_API_KEY: randomUUID()+randomUUID(), SUBSCRIBER_TOKEN_SECRET: randomUUID()+randomUUID(), WEBHOOK_SIGNING_SECRET: randomUUID()+randomUUID(),
 LAMP_PAGE_HOST_ROUTE_ZONE: 'lamp-provider.test', LAMP_PAGE_HOST_TARGET: 'domains.lamp-provider.test' };
test('a page host on a zone outside the deploy account renders as a Worker route, and every inconsistent pair is refused by setting name', () => {
 const render = inputs => renderWranglerToml(deploymentConfig(inputs), { ...resourceNames('production'), databaseId: randomUUID() });
 const routed = render(routeInputs);
 assert.match(routed, /workers_dev = false\nroutes = \[\n  \{ pattern = "status\.example\.org\/\*", zone_name = "lamp-provider\.test" \},\n  \{ pattern = "app\.lamp-provider\.test", custom_domain = true \}\n\]\n/);
 assert.match(routed, /LAMP_PAGE_HOST = "status\.example\.org"\nLAMP_APP_HOST = "app\.lamp-provider\.test"\n/);
 const { LAMP_PAGE_HOST_ROUTE_ZONE, LAMP_PAGE_HOST_TARGET, ...plain } = routeInputs;
 assert.match(render({ ...plain, LAMP_PAGE_HOST: 'status.lamp-provider.test' }), /\{ pattern = "status\.lamp-provider\.test", custom_domain = true \}/);
 const refused = [
  [{ LAMP_PAGE_HOST_TARGET: undefined }, /LAMP_PAGE_HOST_ROUTE_ZONE and LAMP_PAGE_HOST_TARGET must be set together/],
  [{ LAMP_PAGE_HOST_ROUTE_ZONE: undefined }, /LAMP_PAGE_HOST_ROUTE_ZONE and LAMP_PAGE_HOST_TARGET must be set together/],
  [{ LAMP_HOSTING: 'workers-dev' }, /LAMP_PAGE_HOST_ROUTE_ZONE and LAMP_PAGE_HOST_TARGET cannot be used with LAMP_HOSTING=workers-dev/],
  [{ LAMP_PAGE_HOST_ROUTE_ZONE: 'Lamp-Provider.test' }, /LAMP_PAGE_HOST_ROUTE_ZONE must be a bare lowercase hostname/],
  [{ LAMP_PAGE_HOST_TARGET: 'https://domains.lamp-provider.test/' }, /LAMP_PAGE_HOST_TARGET must be a bare lowercase hostname/],
  [{ LAMP_PAGE_HOST_TARGET: 'domains.other.test' }, /LAMP_PAGE_HOST_TARGET must be lamp-provider\.test or a name under it/],
  [{ LAMP_PAGE_HOST: 'status.lamp-provider.test' }, /LAMP_PAGE_HOST is lamp-provider\.test or a name under it/],
  [{ LAMP_PAGE_HOST: 'domains.lamp-provider.test' }, /LAMP_PAGE_HOST must differ from LAMP_PAGE_HOST_TARGET/],
 ];
 for (const [patch, message] of refused) assert.throws(() => deploymentConfig({ ...routeInputs, ...patch }), message);
});

test('a deploy points the stored page hostname at LAMP_PAGE_HOST and changes no other page setting', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'lamp-page-host-binding-'));
 const storage = await database(directory);
 try {
  const first = deploymentConfig({ ...routeInputs, LAMP_PAGE_HOST_ROUTE_ZONE: undefined, LAMP_PAGE_HOST_TARGET: undefined, LAMP_PAGE_HOST: 'status.lamp-provider.test' });
  const row = async () => storage.db.prepare("SELECT * FROM page_settings WHERE id = 'default'").first();
  await storage.db.prepare(setupPageSettingsStatement(first)).run();
  await storage.db.prepare(pageDeploymentBindingsStatement(first)).run();
  const before = await row();
  assert.equal(before.hostname, 'status.lamp-provider.test');
  await storage.db.prepare("UPDATE page_settings SET page_name = 'Edited by the owner' WHERE id = 'default'").run();
  const redeploy = deploymentConfig({ ...routeInputs, MAIL_FROM_ADDRESS: 'another@example.test' });
  await storage.db.prepare(setupPageSettingsStatement(redeploy)).run();
  await storage.db.prepare(pageDeploymentBindingsStatement(redeploy)).run();
  const after = await row();
  assert.equal(after.hostname, 'status.example.org');
  const { hostname: _h, updated_at: _u, ...others } = after;
  const { hostname: _bh, updated_at: _bu, ...beforeOthers } = before;
  assert.deepEqual(others, { ...beforeOthers, page_name: 'Edited by the owner' });
 } finally { await storage.runtime.dispose(); await rm(directory, { recursive: true, force: true }); }
});
