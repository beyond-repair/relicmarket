require('./neon-preload.cjs');
const pg = require('/workspace/streams/relicmarket/app/node_modules/pg');
(async()=>{const p=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});const r=await p.query('select version() v, current_database() d');console.log(r.rows[0].v.slice(0,25),r.rows[0].d);await p.end()})().catch(e=>{console.error('ERR',e.message);process.exit(1)})