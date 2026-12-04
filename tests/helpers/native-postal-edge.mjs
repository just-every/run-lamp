// Only the remote Wrangler operations are replaced. Local setup and production
// builds run normally. No uploaded credentials are retained by this recorder.
import './cloudflare-edge-preload.mjs';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { basename } from 'node:path';
const [, program = '', ...args] = process.argv;
if (['wrangler.js', 'wrangler'].includes(basename(program))) {
  if (args.includes('--remote') && args[0] === 'd1') {
    await import('./fake-wrangler.mjs');
    process.exit(0);
  }
  if (args[0] === 'deploy' && args.includes('--secrets-file')) {
    const read = flag => JSON.parse(readFileSync(args[args.indexOf(flag) + 1], 'utf8'));
    const secrets = read('--secrets-file');
    const postal = secrets.MAIL_PHYSICAL_ADDRESS;
    const sessionMatchesCustody = process.env.LAMP_RECORD_SESSION_CUSTODY === '1'
      ? Boolean(secrets.SESSION_SECRET && secrets.SESSION_SECRET === parseEnv(readFileSync('.rer/deploy/production.secrets.env', 'utf8')).SESSION_SECRET)
      : undefined;
    const config = read('--config');
    const privateFile = (statSync(args[args.indexOf('--secrets-file') + 1]).mode & 0o777) === 0o600;
    const visibleValue = Boolean(postal && JSON.stringify(config).includes(postal));
    writeFileSync(process.env.LAMP_POSTAL_RECEIPT, JSON.stringify({
      postal, sessionMatchesCustody, privateFile, visibleValue, stashed: !existsSync('.dev.vars'), publicPostal: Object.hasOwn(config.vars, 'MAIL_PHYSICAL_ADDRESS'),
    }), { flag: 'wx', mode: 0o600 });
    // Refuse the upload at the edge. There is no deployed Worker to claim.
    process.exit(71);
  }
}
