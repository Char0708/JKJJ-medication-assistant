const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourceRoot = path.join(root, 'src');
const outputRoot = path.join(root, 'dist', 'build', 'mp-weixin');
const localUrl = 'http://127.0.0.1:3000/';
const configuredUrl = String(process.env.VUE_APP_MEDICATION_WEB_URL || localUrl).trim();

if (!outputRoot.startsWith(`${root}${path.sep}`)) throw new Error('miniapp output escaped project root');
if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/|$)/i.test(configuredUrl)
  && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(configuredUrl)) {
  throw new Error('VUE_APP_MEDICATION_WEB_URL must use HTTPS; only local loopback HTTP is allowed for development.');
}
const separator = configuredUrl.includes('?') ? '&' : '?';
const webAppUrl = `${configuredUrl}${separator}container=wechat-miniprogram`;

fs.mkdirSync(outputRoot, { recursive: true });
for (const entry of fs.readdirSync(outputRoot)) {
  fs.rmSync(path.join(outputRoot, entry), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

const files = [
  'app.js', 'app.json', 'app.wxss', 'project.config.json',
  'pages/web/index.js', 'pages/web/index.json', 'pages/web/index.wxml', 'pages/web/index.wxss'
];
for (const relative of files) {
  const source = path.join(sourceRoot, relative);
  const target = path.join(outputRoot, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let content = fs.readFileSync(source, 'utf8');
  if (relative === 'pages/web/index.js') content = content.replace('__MEDICATION_WEB_APP_URL__', JSON.stringify(webAppUrl));
  fs.writeFileSync(target, content, 'utf8');
}
console.log(`[build-native-shell] built native WeChat web-view shell for ${webAppUrl}`);
