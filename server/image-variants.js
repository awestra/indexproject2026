const sharp = require('sharp');
const { createHash } = require('node:crypto');

const cache = new Map();
async function imageVariant(bytes, lowData = false) {
  // Hash the source bytes rather than trusting a filename: the same uploaded
  // image can have several URLs, and changed bytes at an existing URL must
  // produce a fresh derivative instead of reusing stale cached output.
  const key = createHash('sha1').update(bytes).digest('hex');
  let variants = cache.get(key);
  if (!variants) {
    variants = {};
    cache.set(key, variants);
  }
  const name = lowData ? 'low' : 'standard';
  if (!variants[name]) {
    // Store the in-flight promise as well as its eventual buffer. Concurrent
    // requests for the same variant then share one Sharp pipeline instead of
    // repeatedly decoding and resizing the same original image.
    // rotate() honors camera EXIF orientation before dimensions are capped;
    // fit:inside preserves aspect ratio and withoutEnlargement avoids blurry
    // upscales. The lite profile trades detail for fewer downloaded bytes.
    variants[name] = sharp(bytes, { limitInputPixels: 40000000 }).rotate()
      .resize({ width: lowData ? 640 : 1920, height: lowData ? 640 : 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: lowData ? 52 : 78, effort: 4 }).toBuffer()
      // A failed transform is not cached permanently: removing only this
      // promise lets a later request retry without discarding the other size.
      .catch(error => { delete variants[name]; throw error; });
  }
  return variants[name];
}

module.exports = { imageVariant };
