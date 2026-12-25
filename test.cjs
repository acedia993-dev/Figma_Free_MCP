'use strict';
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');
const files = fs.readdirSync(__dirname+'/test').filter(f=>f.endsWith('.cjs')&&f!=='panel.cjs').sort();
if(!files.length) throw Error('No tests found');
const res = spawnSync(process.execPath,['--test',...files.map(f=>'test/'+f)],{stdio:'inherit',cwd:__dirname});
process.exitCode=res.status ?? 1;
