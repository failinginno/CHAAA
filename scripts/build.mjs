import {TOKEN_ADDRESS,CHAIN_ID} from '../src/project-config.js';
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'dist');
fs.mkdirSync(out,{recursive:true});
for(const name of ['index.html','src','assets','vendor'])fs.cpSync(path.join(root,name),path.join(out,name),{recursive:true});
// No backend code, credentials, upstream copies or databases are published.
fs.writeFileSync(path.join(out,'api-config.json'),JSON.stringify({enabled:false,brand:'4RELIC',token:TOKEN_ADDRESS,chainId:CHAIN_ID,reason:'newProjectNotConfigured'}));
console.log('Built static 4RELIC to dist/');
