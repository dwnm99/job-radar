import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

if (process.platform !== 'win32') {
  console.error('build:exe requires Windows (.NET Framework csc.exe).');
  process.exit(1);
}

const winDir = process.env.WINDIR || 'C:\\Windows';
const candidates = [
  path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
];

const cscPath = candidates.find((p) => fs.existsSync(p));
if (!cscPath) {
  console.error('Could not locate .NET Framework csc.exe in:', candidates.join(', '));
  process.exit(1);
}

const rootDir = process.cwd();
const srcFile = path.join(rootDir, 'launcher', 'JobRadarLauncher.cs');
const outFile = path.join(rootDir, 'Job Radar.exe');

execFileSync(
  cscPath,
  [
    '-nologo',
    '-target:winexe',
    '-optimize+',
    `-out:${outFile}`,
    '-r:System.Windows.Forms.dll',
    srcFile,
  ],
  { stdio: 'inherit' }
);

const stat = fs.statSync(outFile);
console.log(`Built ${path.basename(outFile)} (${(stat.size / 1024).toFixed(1)} KB)`);
