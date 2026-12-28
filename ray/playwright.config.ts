import { defineConfig } from '@playwright/test';
const baseURL=process.env.OMNIS_TEST_BASE_URL||'http://127.0.0.1:4173';
// The recovery test intercepts a built chunk. Never reuse a running user session.
export default defineConfig({testDir:'tests/ui',timeout:45000,expect:{timeout:12000},workers:1,retries:0,reporter:[['list'],['html',{open:'never'}]],use:{baseURL,channel:'msedge',viewport:{width:1440,height:900},trace:'retain-on-failure',screenshot:'only-on-failure'},webServer:{command:'pnpm start',url:baseURL+'/api/health',reuseExistingServer:false,timeout:60000}});
