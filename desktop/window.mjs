// Show a page in its own window, using the Edge or Chrome already on this computer.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const places = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
const browser = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']
  .flatMap(name => places.map(place => join(place, name))).find(existsSync);

// The window keeps its own browser profile in `folder`, apart from everyday browsing.
export function createWindow(folder) {
  const profile = join(folder, 'profile');
  mkdirSync(profile, {recursive:true});
  const open = url => {
    if (!browser) throw Error('Microsoft Edge or Google Chrome is needed to show the app window.');
    return new Promise((done, fail) => spawn(browser, ['--app=' + url, '--user-data-dir=' + profile, '--start-maximized',
      '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-background-mode',
      '--disable-features=msImplicitSignin'], {stdio:'ignore'}).on('error', fail).on('exit', done));
  };
  // The browser holds this file for as long as one of its windows is open.
  const isOpen = () => existsSync(join(profile, 'lockfile'));
  return {
    async show(url) {
      await open(url);
      while (isOpen()) await new Promise(next => setTimeout(next, 500));
    },
    raise: url => void open(url).catch(() => {}),
    async message(text) {
      const page = join(folder, 'message.html');
      const safe = text.replace(/[&<>]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;'})[c]);
      writeFileSync(page, `<!doctype html><html lang="en"><meta charset="utf-8"><title>India Command Center</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;background:#08090b;color:#e8eef5;font:18px/1.6 "Segoe UI",sans-serif}main{max-width:36em;padding:2em}h1{font-size:1.4em}p{white-space:pre-wrap}</style>
<main><h1>India Command Center did not start</h1><p>${safe}</p></main></html>`);
      await this.show(pathToFileURL(page).href);
    },
  };
}
