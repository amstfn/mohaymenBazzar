import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup } from 'node:sqlite';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { openMarketplace } from '../db/open.mjs';
import { issueInvite } from '../accounts.mjs';
import { issueReset } from '../management.mjs';
import { listReports, resolveReport } from '../moderation.mjs';

function snapshot(db) {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const rows = table => db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all();
  return {
    members: rows('members'), listings: rows('listings'), comments: rows('comments'),
    photos: rows('listing_photos').map(({image, ...row}) => ({
      ...row, sha256: createHash('sha256').update(image).digest('hex'),
    })),
  };
}

test('two sellers, viewer, guest, process restart and isolated restore', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'market-acceptance-'));
  const file = join(dir,'market.sqlite');
  const copy = join(dir,'restore.sqlite');
  let child, origin, browser;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exited = once(child, 'exit');
    if (child.connected) child.disconnect();
    const [code] = await exited;
    assert.equal(code,0);
  }
  t.after(async () => {
    await browser?.close();
    await stop();
    rmSync(dir,{recursive:true,force:true});
  });
  async function start(path) {
    child = fork(new URL('./fixture.mjs',import.meta.url),[path],{execArgv:[]});
    const [port] = await Promise.race([
      once(child,'message'),
      once(child,'exit').then(() => { throw new Error('Server exited before ready'); }),
    ]);
    origin = 'http://127.0.0.1:' + port;
    assert.equal(await (await fetch(origin + '/healthz')).text(),'ok');
  }
  const db = openMarketplace(file);
  const codes = [issueInvite(db,true),issueInvite(db,false),issueInvite(db,true)];
  db.close();
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(executablePath ? {executablePath} : {channel:'chrome'});
  t.diagnostic('Chromium ' + browser.version());
  const password = randomBytes(24).toString('hex');
  const errors = [];
  async function account(name, width, invite) {
    const page = await browser.newPage({viewport:{width,height:844}});
    page.setDefaultTimeout(10000);
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(origin);
    if (invite) {
      await page.click('#register');
      await page.fill('#invite',invite);
      await page.fill('#displayName',name);
    }
    await page.fill('#username',name);
    await page.fill('#password',password);
    await page.click('#submit');
    await page.click('.enter');
    await page.waitForSelector('#account-name');
    assert.equal(await page.textContent('#account-name'),name);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    return page;
  }
  await start(file);
  const seller = await account('Seller',1280,codes[0]);
  await seller.click('#empty-action');
  await seller.fill('#title','کیک خانگی');
  await seller.fill('#description','نمونهٔ آزمایشی');
  await seller.fill('#price','۱۲۵۰۰');
  await seller.fill('#stock','۲');
  await seller.fill('#contact_ref','team@example.test');
  for (const [i,format] of ['png','jpeg','webp'].entries()) {
    const buffer = await sharp({create:{width:160+i,height:120,channels:3,background:'#23654a'}})
      .toFormat(format).toBuffer();
    await seller.setInputFiles('#photos',{name:'sample.'+format,mimeType:'image/'+format,buffer});
    await seller.waitForFunction(n => document.querySelectorAll('#preview img').length === n, i+1);
  }
  await seller.click('#save');
  await seller.waitForSelector('.card-trigger');
  const viewer = await account('Viewer',390,codes[1]);
  const other = await account('Other',320,codes[2]);
  assert.equal(await viewer.isVisible('#create'),false);
  await viewer.fill('#search','كيك');
  await viewer.click('button[value="food"]');
  await viewer.click('.card-trigger');
  await viewer.waitForSelector('#comment-text');
  assert.match(await viewer.textContent('#content'), /team@example\.test/);
  assert.equal(await viewer.isVisible('#edit'),false);
  await viewer.click('#report-listing');
  await viewer.fill('#report-note','synthetic listing report');
  await viewer.click('#report-submit');
  await viewer.waitForFunction(() => document.querySelector('#report-feedback').textContent.includes('ثبت شد'));
  await viewer.fill('#comment-text','موجود است؟');
  await viewer.click('#comment-submit');
  await viewer.waitForSelector('#comment-list li');
  // Local read sample only. No timing threshold or multi-user capacity claim.
  const timings = [];
  for (let i=0; i<30; i++) {
    const startTime = performance.now();
    const response = await viewer.request.get(origin + '/api/listings');
    assert.equal(response.status(),200);
    const {items} = await response.json();
    assert.equal(items.length,1);
    assert.equal(items[0].photoIds.length,3);
    timings.push(performance.now()-startTime);
    await response.dispose();
  }
  timings.sort((a,b) => a-b);
  t.diagnostic('30 sequential local catalog reads (ms), median ' +
    ((timings[14]+timings[15])/2).toFixed(1) + ', p95 ' + timings[28].toFixed(1));
  const photo = await viewer.locator('.full-photo').evaluate(el => el.src);
  assert.equal((await fetch(photo)).status,401);
  assert.equal((await viewer.request.get(photo)).status(),200);
  await other.click('.card-trigger');
  await other.waitForSelector('#comment-list li');
  await other.click('#comment-list button');
  await other.selectOption('#report-reason','inappropriate');
  await other.click('#report-submit');
  await other.waitForFunction(() => document.querySelector('#report-feedback').textContent.includes('ثبت شد'));
  const moderationDb = openMarketplace(file);
  const reports = listReports(moderationDb);
  assert.equal(reports.length,2);
  for (const report of reports) resolveReport(moderationDb,report.id,'dismiss','qa');
  moderationDb.close();
  assert.equal(await other.isVisible('#archive'),false);
  await seller.click('.card-trigger');
  await seller.click('#edit');
  await seller.fill('#stock','۰');
  await seller.click('#save');
  await seller.getByText('ناموجود',{exact:true}).waitFor();
  await stop();

  const source = openMarketplace(file);
  const before = snapshot(source);
  assert.deepEqual([before.members.length,before.listings.length,before.photos.length,before.comments.length],[3,1,3,1]);
  assert.equal(before.listings[0].stock,0);
  assert.equal(before.listings[0].price_toman,12500);
  await backup(source,copy);
  source.close();
  await start(file);
  await viewer.goto(origin + '/market');
  await viewer.click('.card-trigger');
  await viewer.waitForSelector('#comment-list li');
  assert.match(await viewer.textContent('#content'),/ناموجود/);
  const currentPhoto = await viewer.locator('.full-photo').evaluate(el => el.src);
  await seller.goto(origin + '/market');
  await seller.click('.card-trigger');
  seller.once('dialog',d => d.accept());
  await seller.click('#archive');
  await seller.getByText('بایگانی‌شده',{exact:true}).waitFor();
  assert.equal((await viewer.request.get(currentPhoto)).status(),404);
  assert.equal((await seller.request.get(currentPhoto)).status(),200);
  await stop();

  const restored = openMarketplace(copy);
  assert.deepEqual(snapshot(restored),before);
  // Never bring old session or invitation tokens back into service on restore.
  restored.exec('BEGIN; DELETE FROM sessions; DELETE FROM invites; DELETE FROM password_resets; COMMIT;');
  restored.close();
  await start(copy);
  assert.equal((await viewer.request.get(origin+'/api/me')).status(),401);
  const recovered = await account('Viewer',390);
  await recovered.click('.card-trigger');
  await recovered.waitForSelector('#comment-list li');
  assert.equal(await recovered.textContent('#comment-list li p'),'موجود است؟');
  assert.equal(await recovered.locator('#content .photo-row img').count(),3);
  await recovered.waitForFunction(() => document.querySelector('.full-photo')?.naturalWidth === 160);
  const managementDb = openMarketplace(copy);
  const reset = issueReset(managementDb,'viewer');
  managementDb.close();
  const recovery = await browser.newPage({viewport:{width:390,height:844}});
  recovery.on('pageerror', err => errors.push(err.message));
  await recovery.goto(origin);
  await recovery.click('#recover');
  await recovery.fill('#reset-token','invalid');
  await recovery.fill('#password','synthetic invalid token passphrase');
  await recovery.click('#submit');
  await recovery.waitForFunction(() => document.querySelector('#error').textContent.length > 0);
  await recovery.fill('#reset-token',reset);
  const newPassword = randomBytes(24).toString('hex');
  await recovery.fill('#password',newPassword);
  await recovery.click('#submit');
  await recovery.waitForFunction(() => document.querySelector('#notice').textContent.includes('رمز تغییر کرد'));
  assert.equal((await recovered.request.get(origin + '/api/me')).status(),401);
  await recovery.fill('#username','Viewer');
  await recovery.fill('#password',newPassword);
  await recovery.click('#submit');
  await recovery.waitForSelector('.enter');
  assert.deepEqual(errors,[]);
});
