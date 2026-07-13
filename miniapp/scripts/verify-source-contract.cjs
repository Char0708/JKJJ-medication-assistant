const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', 'src');
const moduleRoot = path.resolve(root, '..', '..');
const packageJson = fs.readFileSync(path.resolve(root, '..', 'package.json'), 'utf8');
const appJson = fs.readFileSync(path.join(root, 'app.json'), 'utf8');
const projectConfig = fs.readFileSync(path.join(root, 'project.config.json'), 'utf8');
const webPage = fs.readFileSync(path.join(root, 'pages', 'web', 'index.wxml'), 'utf8');
const webPageScript = fs.readFileSync(path.join(root, 'pages', 'web', 'index.js'), 'utf8');
const buildScript = fs.readFileSync(path.resolve(root, '..', 'scripts', 'build-native-shell.cjs'), 'utf8');
const residentPage = fs.readFileSync(path.join(moduleRoot, 'prototype', 'src', 'App.vue'), 'utf8');
const residentApi = fs.readFileSync(path.join(moduleRoot, 'prototype', 'src', 'services', 'medicationApiAdapter.js'), 'utf8');
const requiredPaths = ['/api/service-people', '/medications', '/today', '/records', '/personal-reminders', '/reminder-instances/', '/drug-manuals/search'];
for (const value of requiredPaths) {
  if (!residentApi.includes(value)) throw new Error(`resident application is missing API contract: ${value}`);
}
for (const text of ['全部为虚构数据', '用户自述', '不能证明药物实际服下', '不等同于医生停药', '第三方']) {
  if (!residentPage.includes(text)) throw new Error(`resident application is missing safety label: ${text}`);
}
if (!webPage.includes('<web-view') || !webPage.includes('src="{{webAppUrl}}"')) throw new Error('miniapp must be a thin web-view shell');
if (!webPageScript.includes('__MEDICATION_WEB_APP_URL__')) throw new Error('build-time Web URL placeholder missing');
if (!appJson.includes('pages/web/index') || /pages\/(today|medications|records|manuals|medication|personal)\//.test(appJson)) {
  throw new Error('miniapp must expose only the validated resident web application');
}
if (!buildScript.includes('VUE_APP_MEDICATION_WEB_URL') || !buildScript.includes('http://127.0.0.1:3000/')) throw new Error('web application URL contract missing');
if (!buildScript.includes("/^https:")) throw new Error('production HTTPS boundary missing');
if (!projectConfig.includes('"appid": "touristappid"') || !projectConfig.includes('"urlCheck": false')) throw new Error('local WeChat project boundary missing');
if (/dcloudio|vue|webpack|uniStatistics/.test(packageJson)) throw new Error('thin shell must not depend on a second UI runtime');
console.log('[verify-source-contract] native web-view shell and validated resident application contract verified');
