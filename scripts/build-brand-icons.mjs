/**
 * توليد كل أيقونات الهوية من ملف SVG واحد:
 *   public/brand/whb-lex-icon.svg
 * المخرجات:
 *   build/icon.png + build/icon.ico (سطح المكتب)
 *   public/icon-{192,512,1024}.png و public/icon-maskable-512.png
 *   public/icons/* (PWA + Apple)
 *   android mipmaps (أيقونة تطبيق الجوال)
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const root = path.resolve(import.meta.dirname, '..');
const svg = fs.readFileSync(path.join(root, 'public/brand/whb-lex-icon.svg'));
const pngAt = (size) => sharp(svg, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

const outputs = [
  ['build/icon.png', 1024],
  ['public/icon-1024.png', 1024],
  ['public/icon-512.png', 512],
  ['public/icon-192.png', 192],
  ['public/icon-maskable-512.png', 512],
  ['public/icons/icon-1024.png', 1024],
  ['public/icons/icon-512.png', 512],
  ['public/icons/icon-192.png', 192],
  ['public/icons/icon-maskable-512.png', 512],
  ['public/icons/apple-touch-icon.png', 180],
];

for (const [file, size] of outputs) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, await pngAt(size));
  console.log(`✓ ${file} (${size}px)`);
}

// أيقونة سطح المكتب متعددة المقاسات
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoBuffers = [];
for (const size of icoSizes) icoBuffers.push(await pngAt(size));
fs.writeFileSync(path.join(root, 'build/icon.ico'), await pngToIco(icoBuffers));
console.log(`✓ build/icon.ico (${icoSizes.join(', ')})`);

// أيقونات تطبيق أندرويد
const androidRes = path.join(root, 'android/app/src/main/res');
if (fs.existsSync(androidRes)) {
  const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [density, size] of Object.entries(densities)) {
    const dir = path.join(androidRes, `mipmap-${density}`);
    if (!fs.existsSync(dir)) continue;
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), await pngAt(size));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), await pngAt(size));
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), await pngAt(size));
    console.log(`✓ android mipmap-${density} (${size}px)`);
  }
}

// شاشة البداية (Splash) لأندرويد — خلفية كحلية والشعار في المنتصف
if (fs.existsSync(androidRes)) {
  const iconFull = await pngAt(1024);
  for (const dirName of fs.readdirSync(androidRes).filter((d) => d.startsWith('drawable'))) {
    const file = path.join(androidRes, dirName, 'splash.png');
    if (!fs.existsSync(file)) continue;
    const meta = await sharp(file).metadata();
    const width = meta.width || 2732;
    const height = meta.height || 2732;
    const logo = await sharp(iconFull).resize(Math.round(Math.min(width, height) * 0.3)).png().toBuffer();
    const composed = await sharp({
      create: { width, height, channels: 4, background: '#0F172A' },
    })
      .composite([{ input: logo, gravity: 'centre' }])
      .png()
      .toBuffer();
    fs.writeFileSync(file, composed);
    console.log(`✓ splash ${dirName} (${width}x${height})`);
  }
}

console.log('تم توليد جميع الأيقونات من الشعار الرسمي.');
