const fs = require('node:fs');
const path = require('node:path');

const outputDir = path.resolve(__dirname, '..', 'dist', 'build', 'mp-weixin');
const required = [
  'app.js', 'app.json', 'project.config.json',
  'pages/web/index.js', 'pages/web/index.wxml'
];
for (const relative of required) {
  if (!fs.existsSync(path.join(outputDir, relative))) {
    console.error(`[verify-mp-output] missing output file: ${relative}`);
    process.exit(1);
  }
}
const appJson = JSON.parse(fs.readFileSync(path.join(outputDir, 'app.json'), 'utf8'));
if (JSON.stringify(appJson.pages) !== JSON.stringify(['pages/web/index'])) {
  console.error(`[verify-mp-output] unexpected active pages: ${JSON.stringify(appJson.pages)}`);
  process.exit(1);
}
const webWxml = fs.readFileSync(path.join(outputDir, 'pages', 'web', 'index.wxml'), 'utf8');
if (!webWxml.includes('<web-view')) {
  console.error('[verify-mp-output] web-view component missing from output');
  process.exit(1);
}
const projectConfig = JSON.parse(fs.readFileSync(path.join(outputDir, 'project.config.json'), 'utf8'));
if (projectConfig.compileType !== 'miniprogram') {
  console.error('[verify-mp-output] output is not a mini program project');
  process.exit(1);
}
function collect(directory, extension) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? collect(target, extension) : entry.name.endsWith(extension) ? [target] : [];
  });
}
for (const file of collect(outputDir, '.js')) {
  const source = fs.readFileSync(file, 'utf8');
  for (const marker of ["Export 'recyclableRender' is not defined", 'Module parse failed', "Cannot read properties of undefined (reading 'prototype')"]) {
    if (source.includes(marker)) {
      console.error(`[verify-mp-output] invalid build output: ${path.relative(outputDir, file)}: ${marker}`);
      process.exit(1);
    }
  }
  for (const marker of ['[uni统计 2.0]', 'tongji.dcloud.io', 'stat.dcloud.io']) {
    if (source.includes(marker)) {
      console.error(`[verify-mp-output] unexpected telemetry runtime: ${path.relative(outputDir, file)}: ${marker}`);
      process.exit(1);
    }
  }
}
for (const file of collect(outputDir, '.wxss')) {
  if (fs.readFileSync(file, 'utf8').includes('[data-v-')) {
    console.error(`[verify-mp-output] incompatible scoped style: ${path.relative(outputDir, file)}`);
    process.exit(1);
  }
}
console.log('[verify-mp-output] verified miniapp/dist/build/mp-weixin');
