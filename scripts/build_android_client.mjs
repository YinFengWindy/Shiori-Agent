import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import {loadConfig} from './android-ota/protocol.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const ota=await loadConfig(path.join(root,'apps/android/ota.json'));
const generatedApi=await fs.readFile(path.join(root,'apps/client/src/api/requests.generated.ts'),'utf8');
if(Number(generatedApi.match(/export const CLIENT_API_VERSION = (\d+) as const;/)?.[1])!==ota.clientApi)throw new Error('Android OTA API lane differs from the generated client contract');
const sourceRevision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
if(!/^[a-f0-9]{40}$/.test(sourceRevision))throw new Error('Invalid Android bundle source revision');
const require=createRequire(import.meta.url);
const clientRequire=createRequire(path.join(root,'apps/client/package.json'));
const postcss=clientRequire('postcss'),tailwind=clientRequire('tailwindcss'),autoprefixer=clientRequire('autoprefixer');
const styleFile=path.join(root,'apps/client/src/styles.css');
const legacyInput=(await fs.readFile(styleFile,'utf8')).replace('@import "./tokens.css";',await fs.readFile(path.join(root,'apps/client/src/tokens.css'),'utf8'));
const shared=await postcss([tailwind({config:path.join(root,'apps/client/tailwind.config.ts')}),autoprefixer]).process(legacyInput,{from:styleFile});
// Put the legacy preflight below Sasuga utilities. An unlayered universal border
// reset otherwise wins over the real component's layered ui-border class.
await fs.writeFile(path.join(root,'apps/client/src/mobile/shared.generated.css'),'@layer theme, base, shiori-shared, components, utilities;\n@layer shiori-shared {\n'+shared.css+'\n}\n','utf8');
const cli=path.join(path.dirname(require.resolve('@tailwindcss/cli/package.json')),'dist/index.mjs');
execFileSync(process.execPath,[cli,'-i','apps/client/src/mobile/sasuga-entry.css','-o','apps/client/src/mobile/sasuga.generated.css','--minify'],{cwd:root,stdio:'inherit'});
const vite=path.join(root,'apps/client/node_modules/vite/bin/vite.js');
execFileSync(process.execPath,[vite,'build','--config','apps/client/vite.android.config.ts'],{cwd:root,stdio:'inherit'});
const target=path.resolve(root,'apps/android/app/src/main/assets/client');
if(path.relative(root,target).replaceAll('\\','/')!=='apps/android/app/src/main/assets/client')throw new Error('Unexpected Android asset destination');
await fs.rm(target,{recursive:true,force:true});
await fs.mkdir(target,{recursive:true});
await fs.cp(path.join(root,'apps/client/dist-android'),target,{recursive:true});
await fs.mkdir(path.join(target,'licenses'),{recursive:true});
await fs.copyFile(path.join(root,'apps/client/src/mobile/sasuga/LICENSE'),path.join(target,'licenses/Sasuga-MIT.txt'));
for(const family of ['mplusrounded1c','mochiypopone'])await fs.copyFile(path.join(root,'apps/client/src/mobile/fonts',family+'-OFL.txt'),path.join(target,'licenses',family+'-OFL.txt'));
await fs.writeFile(path.join(target,'bundle-info.json'),JSON.stringify({schema:1,runtime:ota.runtime,clientApi:ota.clientApi,storageEpoch:ota.storageEpoch,sourceRevision})+'\n','utf8');
console.log('Android client bundle: '+target);
