const sharp = require('sharp');
const { createHash } = require('node:crypto');

const cache = new Map();
async function imageVariant(bytes, lowData = false) {
  const key = createHash('sha1').update(bytes).digest('hex');
  let variants = cache.get(key);
  if (!variants) {
    variants = {};
    cache.set(key, variants);
  }
  const name = lowData ? 'low' : 'standard';
  if (!variants[name]) {
    variants[name] = sharp(bytes, { limitInputPixels: 40000000 }).rotate()
      .resize({ width: lowData ? 640 : 1920, height: lowData ? 640 : 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: lowData ? 52 : 78, effort: 4 }).toBuffer()
      .catch(error => { delete variants[name]; throw error; });
  }
  return variants[name];
}

module.exports = { imageVariant };
