import {join,resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {setupPageSettingsStatement} from '../ops-config.mjs';

// Setup's first Worker request may publish company content. Its native page
// settings must already exist, including any explicit overrides in the answers.
export async function initializePage(context){
 const {input}=context;
 const bindings={...JSON.parse(await readFile(join(context.root,'dist/server/wrangler.json'),'utf8')).vars,...context.vars};
 const config={pageName:input.LAMP_PAGE_NAME,pageTagline:input.LAMP_PAGE_TAGLINE,pageAccentColor:input.LAMP_ACCENT_COLOR || '#2563eb',pageTimezone:input.LAMP_PAGE_TIMEZONE,pageHost:bindings.LAMP_PAGE_HOST,mailFromAddress:bindings.MAIL_PROVIDER==='rer'?bindings.MAIL_FROM:bindings.MAIL_FROM_ADDRESS};
 return ['pnpm',['exec','wrangler','d1','execute','DB','--local','--config',join(context.root,'wrangler.jsonc'),'--persist-to',resolve(context.root,context.env?.RER_STATE_DIR??process.env.RER_STATE_DIR??'.wrangler/state'),'--command',setupPageSettingsStatement(config)],{step:'setup'}];
}

// Base claims identity after Lamp has initialized the page.
export async function nativeOwner(context){
 const {origin,input,vars,signal,store}=context;
 if(context.demo){
  const claimed=await fetch(new URL('/auth/bootstrap',origin),{method:'POST',signal,redirect:'manual',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({token:vars.SETUP_TOKEN,displayName:'Demo owner',returnTo:'/app'})});
  await claimed.body?.cancel();
  if(claimed.status!==303)throw context.fail('setup');
  await store.step('Disposable demo owner claimed');
  return;
 }
 const status=await fetch(new URL('/setup/status',origin),{signal,redirect:'error'});
 await status.body?.cancel();
 if(status.status===200){
  await store.step('Existing owner and page preserved');
  if(input.LAMP_ACCENT_COLOR)await store.step('Your existing accent colour was kept. You can change it in Settings → Look.');
  return;
 }
 if(status.status!==409)throw context.fail('setup');
 const claimed=await fetch(new URL('/auth/bootstrap',origin),{method:'POST',signal,redirect:'manual',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({token:vars.SETUP_TOKEN,displayName:input.OWNER_DISPLAY_NAME,returnTo:'/setup'})});
 await claimed.body?.cancel();if(claimed.status!==303)throw context.fail('setup');
 const health=await fetch(new URL('/health',origin),{signal,redirect:'error'});await health.body?.cancel();
 await store.step('Owner and page are ready');
}
