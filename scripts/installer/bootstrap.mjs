import {join,resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {accentColor,setupPageSettingsStatement} from '../ops-config.mjs';
import {wranglerDatabase} from '../signin-link/database.mjs';

// Base claims identity. Lamp initializes only its product settings.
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
 const configPath=join(context.root,'wrangler.jsonc');
 const persistence=resolve(context.root,context.env?.RER_STATE_DIR??process.env.RER_STATE_DIR??'.wrangler/state');
 if(status.status===200){
  const query=wranglerDatabase({config:configPath,remote:false,persistence,cwd:context.root,signal});
  const [settings]=await query("SELECT accent_color FROM page_settings WHERE id = 'default'");
  if(!settings?.accent_color)throw Error('The existing status page has no saved accent colour.');
  await store.step('Existing owner and page preserved');
  if(input.LAMP_ACCENT_COLOR)await store.step('Your existing accent colour was kept. You can change it in Settings → Look.');
  // rer saves these answers for deploy after the owner hook returns.
  input.LAMP_ACCENT_COLOR=accentColor(settings.accent_color);
  return;
 }
 if(![409,503].includes(status.status))throw context.fail('setup');
 if(status.status===409){
  const claimed=await fetch(new URL('/auth/bootstrap',origin),{method:'POST',signal,redirect:'manual',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({token:vars.SETUP_TOKEN,displayName:input.OWNER_DISPLAY_NAME,returnTo:'/setup'})});
  await claimed.body?.cancel();if(claimed.status!==303)throw context.fail('setup');
 }
 const bindings={...JSON.parse(await readFile(join(context.root,'dist/server/wrangler.json'),'utf8')).vars,...vars};
 const config={pageName:input.LAMP_PAGE_NAME,pageTagline:input.LAMP_PAGE_TAGLINE,pageAccentColor:accentColor(input.LAMP_ACCENT_COLOR),pageTimezone:input.LAMP_PAGE_TIMEZONE,pageHost:bindings.LAMP_PAGE_HOST,mailFromAddress:bindings.MAIL_PROVIDER==='rer'?bindings.MAIL_FROM:bindings.MAIL_FROM_ADDRESS};
 await context.run('Saving the status page','pnpm',['exec','wrangler','d1','execute','DB','--local','--config',configPath,'--persist-to',persistence,'--command',setupPageSettingsStatement(config)],{cwd:context.root,step:'setup'});
 const health=await fetch(new URL('/health',origin),{signal,redirect:'error'});await health.body?.cancel();
 await store.step('Owner and page are ready');
}
