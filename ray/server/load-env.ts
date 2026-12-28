import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
// Local credentials remain server-only; the browser never receives them.
if(existsSync('.env.local'))loadEnvFile('.env.local');
