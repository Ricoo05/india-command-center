/* global console, process */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
const directories=['src','server','shared','scripts','tests'];let count=0;const failures=[];
async function scan(directory){for(const item of await readdir(directory,{withFileTypes:true})){const path=join(directory,item.name);if(item.isDirectory())await scan(path);else if(/\.(?:ts|tsx|js|mjs|json|css)$/.test(item.name)){count++;const content=await readFile(path,'utf8');if(/sk-(?:proj|svcacct)-[A-Za-z0-9_-]{30,}/.test(content)||/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(content))failures.push(path);}}}
for(const directory of directories)await scan(directory);
const main=await readFile('server/app.ts','utf8');for(const header of ['Content-Security-Policy','X-Content-Type-Options','X-Frame-Options','Permissions-Policy'])if(!main.includes(header))failures.push('Missing '+header);
console.log(JSON.stringify({filesScanned:count,findings:failures.length,files:failures}));if(failures.length)process.exitCode=1;
