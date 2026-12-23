const N='/workspace/streams/relicmarket/scratch/node_modules/';
const { Pool, neonConfig } = require(N+'@neondatabase/serverless'); neonConfig.webSocketConstructor = require(N+'ws');
(async()=>{ const p = new Pool({connectionString: process.env.DATABASE_URL_UNPOOLED});
 const r = await p.query("update listings set status='removed', updated_at=now() where id=$1 and title like 'VERIFY photo test%' returning id,status",['d79a9d0a-d267-4044-ab7a-2b7a4a6414bf']); console.log(JSON.stringify(r.rows)); await p.end(); })();
