import { installationSignIn } from "./installation-presentation";
import { createOperatorRolesRepository } from '../../features/operators/roles.repository';
import { AuthError, createAuthHandler, createSignInHandler, securityHeaders } from '@runeditrun/rer/modules/operator-auth';
import { hashToken } from '@runeditrun/rer/internal/modules/operator-auth/crypto.mjs';
import { createDependencies } from '@runeditrun/rer/modules/dependencies';
import { createIdpOwnerClaimHandler, createOwnerClaimHandler } from '@runeditrun/rer/modules/owner-claim';
import { authConfig } from './config';
import { identitySettingsPage } from './identity-settings-page';
import { ownerClaimConfig } from './claim';
import { hostedOwnerSignInReturn } from './owner-signin-return';
import { ownerProfileResponse } from './owner-profile-http';
import { finishInstallerFirstRun } from '../../features/setup/installer-first-run';
import { applyBindingSetup } from '../../features/setup/binding-setup';
import { createSetupRepository } from '../../features/setup/repository';
import { openDoorAtFirstClaim } from '../../features/statuspage-import/door-claim';
import { keySetFetch, requestTokenKeyId } from '../security/verification-keys';
import type { AppBindings } from '../../app/types';
import { ownerOnlyMail, productMailOff } from '../../app/mail';
import type { AppServices } from '../../app/services';
export async function authResponse(request:Request,env:AppBindings,services:AppServices):Promise<Response> {
  const response = await authResponseInternal(request,env,services);
  if (response.status === 403) {
    const session = await services.auth().getSession(request);
    if (session) await createOperatorRolesRepository(env.DB).denied(session.operator.id,request.method,new URL(request.url).pathname);
  }
  return response;
}
async function authResponseInternal(request:Request,env:AppBindings,services:AppServices):Promise<Response> {
  try {
    // Google and Okta set up in Settings are composed in before Base builds its providers.
    const stored=await services.signIn.composed(),auth=await services.signInAuth(request),config=authConfig(env,stored),url=new URL(request.url);
    if (url.pathname === '/auth/rer-mail-proof') {
      return await auth.proveOwnerMail(request) ?? new Response('Not found', { status: 404 });
    }
    const profile = await ownerProfileResponse(request, url, auth.ownerProfile, config, async () => !await services.signIn.requiredProvider());
    if (profile) return profile;
    const signedIn = await signedInOwnerRedirect(request, auth);
    if (signedIn) return signedIn;
    // A host-configured key set selects native signed claims. Claims never choose their own authority.
    // The signed claim exists only on its own route, and only while the platform still holds SETUP_TOKEN. The trust stays bound after the
    // claim (the import door reads it), but the platform then retires the token: every other route must not build the handler.
    const required = url.pathname === '/auth/owner-signin' ? null : await services.signIn.requiredProvider();
    const publicAuth = required ? requireProvider(auth, required, async token =>
      services.signIn.hasTerminalOwnerLink(await hashToken(config.SESSION_SECRET, 'link', token))) : auth;
    const trust = url.pathname === '/auth/owner-claim' ? ownerClaimConfig(env) : null;
    let response = !trust ? null : !env.SETUP_TOKEN ? Response.json({ error: 'claim_unavailable' }, { status: 409, headers: securityHeaders() })
      : await createOwnerClaimHandler({ db: env.DB, authConfig: config,
        clientIp: () => config.local ? 'loopback' : request.headers.get('CF-Connecting-IP') ?? '',
        ...trust,
      })(request);
    if (!response) {
      // The linked Auth provider's key set is held between anonymous claim attempts instead of fetched for each.
      const keys=keySetFetch(undefined,url.pathname==='/auth/owner-claim'?await requestTokenKeyId(request,'token'):null);
      const claim=createIdpOwnerClaimHandler({db:env.DB,authConfig:config,clientIp:()=>config.local?'loopback':request.headers.get('CF-Connecting-IP')??'',fetch:keys});
      const dependency=await createDependencies({db:env.DB,INSTALLATION_KEY:config.INSTALLATION_KEY,INSTALLATION_KEY_PREVIOUS:config.INSTALLATION_KEY_PREVIOUS,origin:config.origin,name:'Lamp',provider:env.IDENTITY_PROVIDER,local:config.local,auth,
        claimOwner:token=>claim(new Request(config.origin+'/auth/owner-claim',{method:'POST',headers:{Host:new URL(config.origin).host,Origin:config.origin,'Content-Type':'application/json'},body:JSON.stringify({token})}))}).handle(request);
      response = dependency ?? await claim(request) ?? await createSignInHandler(publicAuth,{
        setup:async()=> env.SETUP_TOKEN&&!await services.operators.initialized()?{instructions:'Use the setup token from your installation to claim the first owner.'}:null,
      })(request) ?? await createAuthHandler(publicAuth)(request) ?? new Response('Not found',{status:404});
    }
    if (request.method === 'POST') {
      const startedSession = response.status === 303 && response.headers.has('Set-Cookie');
      const resume = request.headers.get('X-Lamp-Resume-First-Run') === '1';
      // Base checks the installation token before returning already_initialized.
      // Only an explicit installer retry resumes on that response. It never issues a second session.
      const bootstrap = url.pathname === '/auth/bootstrap';
      const claim = url.pathname === '/auth/owner-claim';
      if (startedSession && (bootstrap || claim)) {
        try {
          // An isolated deploy's page and first-run answers are bindings until the first claim stores them.
          await applyBindingSetup(env);
          await finishInstallerFirstRun(env.DB, services.overview);
        } catch {
          if (bootstrap && resume) {
            // The installer will never receive this temporary session.
            const cookie = response.headers.get('Set-Cookie')!.split(';', 1)[0];
            await auth.signOut(new Request(config.origin + '/auth/signout', {
              method: 'POST', headers: { Host: new URL(config.origin).host, Origin: config.origin, Cookie: cookie },
            }));
            return Response.json({ error: 'first_run_publication_failed' }, { status: 503, headers: securityHeaders() });
          }
          // The browser claim is already consumed. Keep its native session so
          // the owner retains access while the installer or scheduler retries.
          console.warn('Lamp could not publish the first status page at owner sign-in. Publication can be retried.');
        }
      } else if (resume && response.status === 409 && (bootstrap || (trust && env.SETUP_TOKEN))) {
        const code = (await response.clone().json() as { error?: string }).error;
        if (bootstrap && code === 'already_initialized') {
          await applyBindingSetup(env);
          await finishInstallerFirstRun(env.DB, services.overview);
        } else if (trust && code === 'claim_unavailable') {
          // With the setup token still bound, Base verified this signed claim before
          // returning 409. Only an existing claim for this installation and owner can resume.
          await applyBindingSetup(env);
          await finishInstallerFirstRun(env.DB, services.overview,
            () => createSetupRepository(env.DB).signedFirstRunOwner(trust.installationId, trust.expectedEmail));
        }
      }
    }
    // A claim's answer (the first claim, or already claimed) and every sign-in
    // that starts a session open a Business-provisioned install's door when no
    // owner choice is recorded yet. The claim already committed, so a failure
    // here is healed by the owner's next claim answer or sign-in.
    if (env.RER_IMPORT_DOOR === 'on' && (['/auth/bootstrap', '/auth/owner-claim'].includes(url.pathname) || response.headers.has('Set-Cookie'))) {
      await openDoorAtFirstClaim(env).catch(error => console.error('Lamp could not open the Business import door at the owner claim.', error));
    }
    if (url.pathname === '/auth/settings/identity' && request.method === 'POST'
      && (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/x-www-form-urlencoded'
      && response.status === 303 && response.headers.get('location') === '/auth/settings/identity') {
      const headers = new Headers(response.headers);
      headers.set('Location', '/auth/settings/identity?saved=1');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    const ownerOnlySignIn = auth.emailSignInAvailable && ownerOnlyMail(env);
    if (!required && !ownerOnlySignIn && productMailOff(env) && url.pathname === '/signin' && request.method === 'GET'
      && response.status === 200 && response.headers.get('content-type')?.includes('text/html')) {
      // Keep Base's provider buttons, notice, setup guard and security headers.
      // This is guidance only: no grant is minted or exposed by the hosted page.
      response = new HTMLRewriter().on('.notice', { element(element) {
        if (!url.searchParams.has('notice') || url.searchParams.get('notice') === 'mail_unavailable') element.remove();
      } }).on('main', { element(element) {
        element.append('<section aria-labelledby="mail-off-signin"><h2 id="mail-off-signin">Email is turned off</h2><p>Email links and invitations are unavailable. The deployment owner can run <code>rer signin</code> from the checkout that deployed this environment, with the same Cloudflare account credentials and deployment record.</p><p>Other operators need a configured sign-in provider or an administrator to enable mail.</p></section>', { html: true });
      } }).transform(response);
    }
    if (url.pathname === '/signin') response = await installationSignIn(response, (await services.pageSettings.get())?.pageName ?? 'Lamp', false, false, Boolean(required), ownerOnlySignIn);
    if (url.pathname === '/auth/owner-signin' && response.status >= 400) return ownerSignInRefused(response);
    if (!config.local) response = hostedOwnerSignInReturn(request, response, config.origin);
    const test = await testFailureOnPane(request, response, auth, config.origin);
    if (test) return test;
    return request.method === 'GET' && url.pathname === '/auth/settings/identity'
      ? await identitySettingsPage(response, { origin: config.origin, providers: config.providers, identityProvider: env.IDENTITY_PROVIDER || undefined, local: Boolean(import.meta.env?.DEV), saved: url.searchParams.get('saved') === '1' })
      : response;
  } catch(error) {
    const response=Response.json({error:error instanceof AuthError?error.code:'auth_unavailable'},{status:error instanceof AuthError?error.status:503,headers:securityHeaders()});
    return new URL(request.url).pathname === '/auth/owner-signin' ? ownerSignInRefused(response) : response;
  }
}

type LampAuth = Awaited<ReturnType<AppServices['signInAuth']>>;

function requireProvider(auth: LampAuth, required: string, isTerminalOwnerLink: (token: string) => Promise<boolean>): LampAuth {
  const providers = auth.providers;
  const refuse = () => new Response(null, {
    status: 303, headers: { ...securityHeaders(), Location: '/signin?notice=provider_required' },
  });
  async function permittedLink(request: Request, token: string) {
    const preview = await auth.previewLink(request, token);
    // Step-up stays bound to the existing session. A terminal link can open an Owner session.
    if (preview?.kind === 'step_up' || (preview?.kind === 'magic' && await isTerminalOwnerLink(token))) return preview;
    return null;
  }
  return {
    ...auth,
    emailSignInAvailable: false,
    oneClick: undefined,
    providers: providers && {
      ...providers,
      async list() { return (await providers.list()).filter(provider => provider.id === required); },
      begin: (request, provider, input) => provider === required ? providers.begin(request, provider, input) : Promise.resolve(refuse()),
      callback: (request, provider) => provider === required ? providers.callback(request, provider) : Promise.resolve(refuse()),
    },
    async requestMagicLink() { throw new AuthError('provider_required', 403); },
    previewLink: permittedLink,
    async confirmLink(request, input) {
      if (!await permittedLink(new Request(request.url, { headers: request.headers }), input.token)) {
        throw new AuthError('provider_required', 403);
      }
      return auth.confirmLink(request, input);
    },
    async issueReviewSession() { throw new AuthError('provider_required', 403); },
    async setIdentitySettings(request, input) {
      if (input.idpSignIn !== false) return auth.setIdentitySettings(request, input);
      await auth.identitySettings(request);
      throw new AuthError('provider_in_use', 409);
    },
    async unlinkProvider(request, input) {
      if (input.provider !== required) return auth.unlinkProvider(request, input);
      await auth.identitySettings(request);
      throw new AuthError('provider_in_use', 409);
    },
  };
}

// The owner's Test sign-in on Settings › Sign-in: a refusal Base sends to /signin?notice=… (which a signed-in person
// never sees) comes back to the pane instead, with its code. Every other header, the cookies included, stays.
async function testFailureOnPane(request:Request,response:Response,auth:Awaited<ReturnType<AppServices['signInAuth']>>,origin:string):Promise<Response|null> {
  const test=/^\/auth\/oidc\/(google|okta)\/(start|callback)$/.exec(new URL(request.url).pathname);
  const location=response.headers.get('location');
  if (!test||response.status!==303||!location?.startsWith('/signin?notice=')) return null;
  if (!await auth.identitySettings(request).then(()=>true,()=>false)) return null;
  const notice=new URL(location,origin).searchParams.get('notice')??'';
  const headers=new Headers(response.headers);
  headers.set('Location',`/app/settings?test=${test[1]}&result=${/^[a-z_]+$/.test(notice)?notice:'oidc_unavailable'}#sign-in`);
  return new Response(response.body,{status:303,statusText:response.statusText,headers});
}

// A missing, used or expired owner grant sends the person to /signin; the grant route never shows them raw JSON.
async function ownerSignInRefused(response:Response):Promise<Response> {
  const body=(response.headers.get('content-type')??'').includes('json')?await response.json().catch(()=>null) as {error?:unknown}|null:null;
  const notice=typeof body?.error==='string'&&/^[a-z_]+$/.test(body.error)?body.error:'invalid_or_expired';
  return new Response(null,{status:303,headers:{...securityHeaders(),Location:`/signin?notice=${notice}`}});
}

export async function signedInOwnerRedirect(request: Request, auth: ReturnType<AppServices['auth']>): Promise<Response | null> {
  if (new URL(request.url).pathname !== '/signin' || !['GET', 'HEAD'].includes(request.method)) return null;
  const session = await auth.getSession(request);
  return session
    ? new Response(null, { status: 303, headers: { ...securityHeaders(), Location: '/app' } })
    : null;
}
