// Temp shim: route the app's pg.Pool over Neon's WebSocket (443). Not part of the repo.
const path = require('node:path');
const appReq = require('node:module').createRequire('/workspace/streams/relicmarket/app/package.json');
const scratchReq = require('node:module').createRequire('/workspace/streams/relicmarket/scratch/package.json');
const pg = appReq('pg');
const neon = scratchReq('@neondatabase/serverless');
neon.neonConfig.webSocketConstructor = scratchReq('ws');
pg.Pool = neon.Pool;
