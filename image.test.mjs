import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { toWebp } from './image.mjs';

function image(width, height) {
  return sharp({create:{width,height,channels:3,background:'#208844'}});
}

test('photo limits apply to encoded bytes, dimensions and the decoded format', async () => {
  const valid = await image(40,20).png().toBuffer();
  const large = await image(4100,4000).png().toBuffer();
  await assert.rejects(toWebp(large,'image/png'),{status:422});
  await assert.rejects(toWebp(valid,'image/jpeg'),{status:422});
  await assert.rejects(toWebp(Buffer.alloc(5242881),'image/png'),{status:413});
  await assert.rejects(toWebp(valid.subarray(0,20),'image/png'),{status:422});
  await assert.rejects(toWebp(Buffer.from('<svg/>'),'image/png'),{status:422});
});

test('photo orientation is baked in before resize, metadata is discarded', async () => {
  const input = await image(2400,1200).withMetadata({orientation:6}).jpeg().toBuffer();
  const bytes = await toWebp(input,'image/jpeg');
  const meta = await sharp(bytes).metadata();
  assert.equal(meta.format,'webp');
  assert.equal(meta.width,800);
  assert.equal(meta.height,1600);
  assert.equal(meta.exif,undefined);
  assert.equal(meta.orientation,undefined);
  assert.ok(bytes.length <= 1048576);
});
