const { Pool } = require('/workspace/streams/relicmarket/scratch/node_modules/@neondatabase/serverless');
const ws = require('/workspace/streams/relicmarket/scratch/node_modules/ws');
const { neonConfig } = require('/workspace/streams/relicmarket/scratch/node_modules/@neondatabase/serverless'); neonConfig.webSocketConstructor = ws;
(async()=>{ const p = new Pool({connectionString: process.env.DATABASE_URL_UNPOOLED});
 for (const q of ["select status, count(*) from listings group by 1","select count(*) as photos from listing_media","select email from users where email like 'verify-buyer-%' or email like 'seller-%'"]) { try { const r = await p.query(q); console.log(q.slice(0,40), JSON.stringify(r.rows)); } catch(e){ console.log('ERR', q.slice(0,40), e.message.slice(0,100)); } }
 await p.end(); })();
