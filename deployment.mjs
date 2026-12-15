import { isAbsolute } from 'node:path';

export function canonicalOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('MARKETPLACE_ORIGIN must be an HTTPS origin'); }
  if (url.protocol !== 'https:' || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash ||
      (value !== url.origin && value !== url.origin + '/')) {
    throw new Error('MARKETPLACE_ORIGIN must be a canonical HTTPS origin');
  }
  return url.origin;
}

export function deploymentConfig(env) {
  const origin = canonicalOrigin(env.MARKETPLACE_ORIGIN);
  const file = env.MARKETPLACE_DB;
  if (!file || !isAbsolute(file)) throw new Error('MARKETPLACE_DB must be an absolute path');
  return {origin,file};
}
