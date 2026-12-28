import { defineConfig } from '@playwright/test';
const baseURL=process.env.OMNIS_TEST_BASE_URL||'http://127.0.0.1:4173';
export default defineConfig({testDir:'tests/ui',timeout:45000,expect:{timeout:12000},workers:1,retries:0,reporter:[['list'],['html',{open:'never'}]],use:{baseURL,channel:'msedge',viewport:{width:1440,height:900},trace:'retain-on-failure',screenshot:'only-on-failure'},webServer:{command:'pnpm dev',url:baseURL+'/api/health',reuseExistingServer:!process.env.CI,timeout:60000}});
