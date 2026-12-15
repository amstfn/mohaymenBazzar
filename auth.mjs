import { canonicalOrigin } from './deployment.mjs';
import { commentService } from './comments.mjs';
import { upload } from './image.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { AccountError, authenticate, digest, lifetime, member, profile, randomToken } from './accounts.mjs';
import { listingService } from './listings.mjs';
import { contactDomain } from './contact.mjs';
import { resetPassword } from './management.mjs';
import { reportContent } from './moderation.mjs';

const assets = new Map([
  ['/connected.css', ['connected.css', 'text/css']],
  ['/basket.svg', ['basket.svg', 'image/svg+xml']],
  ['/vazirmatn.woff2', ['../node_modules/@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2', 'font/woff2']],
  ['/market', ['market.html', 'text/html']],
  ['/market.css', ['market.css', 'text/css']],
  ['/market.js', ['market.js', 'text/javascript']],
  ['/', ['auth.html', 'text/html']],
  ['/auth.css', ['auth.css', 'text/css']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/auth.js', ['auth.js', 'text/javascript']],
]);

function cookie(req, name) {
  return (req.headers.cookie || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(name + '='))?.slice(name.length + 1) || '';
}

function setCookie(res, name, value, seconds) {
  res.setHeader('Set-Cookie', name + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds);
}

function json(res, body, status = 200) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(body));
}

async function parseBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new AccountError(415, 'قالب درخواست معتبر نیست.');
  }
  let size = 0;
  const parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new AccountError(413, 'درخواست بیش از حد بزرگ است.');
    parts.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* use the same error for malformed and non-object input */ }
  throw new AccountError(422, 'درخواست نامعتبر است.');
}

// The listener remains on loopback. A configured HTTPS origin is used behind the proxy.
export function createAccountServer(db, options = {}) {
  const publicOrigin = options.origin === undefined ? null : canonicalOrigin(options.origin);
  const domain = contactDomain(options.contactDomain ?? 'example.test');
  const listings = listingService(db, {contactDomain:domain});
  const comments = commentService(db);
  let uploads = 0;
  const writes = new Map();
  function limitWrites(id) {
    const now = Date.now();
    const recent = (writes.get(id) || []).filter(time => time > now - 60000);
    if (recent.length >= 30) throw new AccountError(429, 'کمی بعد دوباره تلاش کنید.');
    writes.set(id, [...recent, now]);
  }
  let inFlight = 0;
  let attempts = [];
  async function handle(req, res) {
    const {url, method} = req;
    const origin = publicOrigin || 'http://127.0.0.1:' + req.socket.localPort;
    // Do not trust X-Forwarded-Host or X-Forwarded-Proto from clients.
    if (req.headers.host !== new URL(origin).host) throw new AccountError(403, 'میزبان نامعتبر است.');
    const token = cookie(req, '__Host-market');
    if (method === 'GET' && url === '/market' && !member(db, token)) {
      return res.writeHead(303, {Location:'/'}).end();
    }
    if (method === 'GET' && assets.has(url)) {
      const [file, type] = assets.get(url);
      const bytes = await readFile(new URL('./public/' + file, import.meta.url));
      return res.writeHead(200, {'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type}).end(bytes);
    }
    if (method === 'GET' && url === '/healthz') return res.end('ok');
    const [path, query] = url.split(/\?(.*)/s, 2);
    const thread = /^\/api\/listings\/([1-9]\d*)\/comments$/.exec(path);
    const media = /^\/api\/listings\/([1-9]\d*)\/photos(?:\/([1-9]\d*))?$/.exec(path);
    const item = /^\/api\/listings\/([1-9]\d*)$/.exec(path);
    if (url === '/api/reports' && method === 'POST') {
      const actor = member(db, token);
      if (!actor) throw new AccountError(401, 'لطفاً دوباره وارد شوید.');
      checkWrite(req, origin, profile(actor,token).csrf);
      const input = await parseBody(req);
      const current = member(db, token);
      if (!current) throw new AccountError(401, 'لطفاً دوباره وارد شوید.');
      return json(res, reportContent(db,current,input), 201);
    }
    if (path === '/api/listings' || path === '/api/me/listings' || item || media || thread) {
      const current = () => {
        const row = member(db, token);
        if (!row) throw new AccountError(401, 'لطفاً دوباره وارد شوید.');
        return row;
      };
      const user = current();
      const resource = item || media || thread;
      const id = resource && Number(resource[1]);
      if (resource && !Number.isSafeInteger(id)) throw new AccountError(404, 'آگهی پیدا نشد.');
      if (thread) {
        if (method === 'GET') return json(res, comments.list(user,id,new URLSearchParams(query)));
        if (method !== 'POST') throw new AccountError(405, 'عملیات مجاز نیست.');
        checkWrite(req, origin, profile(user,token).csrf);
        limitWrites(user.id);
        const input = await parseBody(req);
        return json(res, comments.post(current(),id,input), 201);
      }
      if (media && method === 'GET' && media[2]) {
        const photoId = Number(media[2]);
        if (!Number.isSafeInteger(photoId)) throw new AccountError(404, 'عکس پیدا نشد.');
        const bytes = listings.photo(user,id,photoId);
        return res.writeHead(200, {'Content-Type':'image/webp','Content-Length':bytes.length,
          'Cross-Origin-Resource-Policy':'same-origin'}).end(bytes);
      }
      if (!media && method === 'GET') {
        return json(res, item ? listings.detail(user, id) :
          listings.list(user, new URLSearchParams(query), path === '/api/me/listings'));
      }
      if (!(method === 'POST' && path === '/api/listings') && !(method === 'PATCH' && item)
          && !(method === 'PUT' && media && !media[2])) {
        throw new AccountError(405, 'عملیات مجاز نیست.');
      }
      checkWrite(req, origin, profile(user, token).csrf);
      limitWrites(user.id);
      function currentSeller() {
        const seller = current();
        if (!seller.can_sell) throw new AccountError(403, 'فقط فروشنده اجازهٔ تغییر آگهی دارد.');
        return seller;
      }
      const actor = currentSeller();
      if (id) listings.requireOwner(actor,id);
      if (req.headers['content-type']?.split(';')[0] === 'multipart/form-data') {
        if (uploads >= 2) throw new AccountError(429, 'کمی بعد دوباره تلاش کنید.');
        uploads++;
        try {
          const {input, photos, keep} = await upload(req, Boolean(media));
          return json(res, listings.savePhotos(currentSeller(),id,input,photos,keep), id ? 200 : 201);
        } finally { uploads--; }
      }
      if (media) throw new AccountError(415, 'فایل‌ها را با فرم عکس ارسال کنید.');
      const input = await parseBody(req);
      const seller = currentSeller();
      return item ? json(res, listings.update(seller, id, input)) :
        json(res, listings.create(seller, input), 201);
    }
    if (method === 'GET' && url === '/api/csrf') {
      const csrf = randomToken();
      setCookie(res, '__Host-form', csrf, 600);
      return json(res, {csrf});
    }
    if ((method === 'GET' && url === '/api/me') || (method === 'POST' && url === '/api/logout')) {
      const row = member(db, token);
      if (!row) throw new AccountError(401, 'لطفاً دوباره وارد شوید.');
      const data = profile(row, token);
      if (method === 'GET') return json(res, {...data, contactDomain:domain});
      checkWrite(req, origin, data.csrf);
      await parseBody(req);
      db.prepare('DELETE FROM sessions WHERE digest=?').run(digest(token));
      setCookie(res, '__Host-market', '', 0);
      return json(res, {ok:true});
    }
    if (method !== 'POST' || !['/api/login','/api/register','/api/reset'].includes(url)) {
      throw new AccountError(404, 'مسیر پیدا نشد.');
    }
    checkWrite(req, origin, cookie(req, '__Host-form'));
    const input = await parseBody(req);
    attempts = attempts.filter(time => time > Date.now() - 60000);
    if (attempts.length >= 20 || inFlight >= 2) throw new AccountError(429, 'کمی بعد دوباره تلاش کنید.');
    attempts.push(Date.now());
    inFlight++;
    try {
      if (url === '/api/reset') {
        await resetPassword(db, input.token, input.password);
        return json(res, {ok:true});
      }
      const signup = url === '/api/register';
      const result = await authenticate(db, input, signup, token);
      setCookie(res, '__Host-market', result.token, lifetime);
      json(res, result.data, signup ? 201 : 200);
    } finally { inFlight--; }
  }

  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    handle(req, res).catch(error => {
      const known = error instanceof AccountError;
      const status = known ? error.status : 500;
      const prefix = req.url.startsWith('/api/listings') || req.url.startsWith('/api/me/listings')
        ? 'LISTING_' : 'AUTH_';
      json(res, {error: {code: prefix + status, message: known ? error.message : 'خطای داخلی سرور.'}}, status);
    });
  });
}

function checkWrite(req, origin, expected) {
  if (!expected || req.headers.origin !== origin || req.headers['x-csrf-token'] !== expected) {
    throw new AccountError(403, 'درخواست تأیید نشد. صفحه را تازه کنید.');
  }
}
