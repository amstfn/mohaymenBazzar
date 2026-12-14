import sharp from 'sharp';
import busboy from 'busboy';
import { AccountError } from './accounts.mjs';

const fileLimit = 5 * 1024 * 1024;
const requestLimit = 3 * fileLimit + 65536;
const pixelLimit = 16000000;
const tooLarge = () => new AccountError(413, 'حجم هر عکس باید حداکثر ۵ مگابایت باشد.');
const invalid = () => new AccountError(422, 'عکس معتبر JPEG، PNG یا WebP تا ۱۶ مگاپیکسل انتخاب کنید.');
const badForm = () => new AccountError(422, 'اطلاعات ارسالی معتبر نیست. حداکثر ۳ عکس مجاز است.');

function detect(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'png';
  if (bytes.toString('latin1',0,4) === 'RIFF' && bytes.toString('latin1',8,12) === 'WEBP') return 'webp';
}

export async function toWebp(bytes, type) {
  if (bytes.length > fileLimit) throw tooLarge();
  const format = detect(bytes);
  if (!format || type !== 'image/' + format) throw invalid();
  try {
    const source = sharp(bytes, {limitInputPixels:pixelLimit, failOn:'warning'});
    const meta = await source.metadata();
    if (meta.format !== format || meta.width * meta.height > pixelLimit ||
        Math.max(meta.width,meta.height) > 16384 || meta.pages > 1) throw invalid();
    for (const size of [1600, 1100, 720]) {
      const photo = await source.clone().autoOrient()
        .resize(size,size,{fit:'inside',withoutEnlargement:true})
        .webp({quality:82}).toBuffer();
      if (photo.length <= 1048576) return photo;
    }
  } catch { throw invalid(); }
  throw new AccountError(413, 'حجم عکس پس از فشرده‌سازی بیش از یک مگابایت است.');
}

// Read only a bounded multipart body. Limit the number of parts before decoding files.
async function readForm(req) {
  if (Number(req.headers['content-length']) > requestLimit) throw tooLarge();
  let parser;
  try {
    parser = busboy({headers:req.headers, limits:{
      files:3, fields:2, parts:6, fileSize:fileLimit+1, fieldSize:8193,
    }});
  } catch { throw badForm(); }
  const files = [];
  let listing, retained, failure;
  parser.on('field', (name, value, info) => {
    if (info.valueTruncated) failure = badForm();
    else if (name === 'listing' && listing === undefined) listing = value;
    else if (name === 'keepPhotoIds' && retained === undefined) retained = value;
    else failure = badForm();
  });
  for (const event of ['filesLimit','fieldsLimit','partsLimit']) {
    parser.on(event, () => { failure = badForm(); });
  }
  parser.on('file', (name, stream, info) => {
    const file = {type:info.mimeType, chunks:[]};
    files.push(file);
    if (name !== 'photos') failure = badForm();
    stream.on('limit', () => { failure = tooLarge(); });
    stream.on('error', () => { failure = badForm(); });
    stream.on('data', chunk => file.chunks.push(chunk));
  });
  const done = new Promise(resolve => {
    parser.on('error', () => { failure = badForm(); resolve(); });
    parser.on('close', resolve);
  });
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > requestLimit) throw tooLarge();
      if (!failure) parser.write(chunk);
    }
    parser.end();
    await done;
  } finally { parser.destroy(); }
  if (failure) throw failure;
  return {files, listing, retained};
}

export async function upload(req, photosOnly) {
  const {files, listing, retained} = await readForm(req);
  let keep = [];
  if (retained !== undefined) {
    if (req.method !== 'PATCH') throw badForm();
    try { keep = JSON.parse(retained); } catch { throw badForm(); }
    if (!Array.isArray(keep) || keep.length + files.length > 3 ||
        !keep.every(id => Number.isSafeInteger(id) && id > 0) ||
        new Set(keep).size !== keep.length) throw badForm();
  }
  let input;
  if (photosOnly) {
    if (listing !== undefined) throw badForm();
  } else {
    try { input = JSON.parse(listing); } catch { throw badForm(); }
    if (!input || typeof input !== 'object' || Array.isArray(input) || 'archived' in input) throw badForm();
  }
  const photos = [];
  for (const file of files) photos.push(await toWebp(Buffer.concat(file.chunks),file.type));
  return {input, photos, keep};
}
