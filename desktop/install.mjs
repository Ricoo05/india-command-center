// Put an "India Command Center" icon on the Windows desktop. Run it again after moving this folder.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

if (process.platform !== 'win32') throw Error('The desktop icon is for Windows. Elsewhere, use npm start.');
const path = name => fileURLToPath(new URL(name, import.meta.url));
// conhost runs Node without a console window.
const script = `
$ErrorActionPreference = 'Stop'
$file = Join-Path ([Environment]::GetFolderPath('Desktop')) 'India Command Center.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$link.TargetPath = Join-Path $env:WINDIR 'System32\\conhost.exe'
$link.Arguments = '--headless "' + $env:ICC_NODE + '" "' + $env:ICC_START + '" --app'
$link.WorkingDirectory = $env:ICC_ROOT
$link.IconLocation = $env:ICC_ICON
$link.Description = 'Ray and RUTHLESS on this computer'
$link.Save()
$file`;
const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {encoding:'utf8',
  env:{...process.env, ICC_NODE:process.execPath, ICC_START:path('../start.mjs'), ICC_ROOT:path('..'), ICC_ICON:path('icon.ico')}});
if (result.status) throw Error(result.stderr || 'The icon could not be created.');
console.log('Created ' + result.stdout.trim());
