
import { chromium } from '/workspace/streams/relicmarket/app/node_modules/@playwright/test/index.mjs'
import fs from 'node:fs'
const U = 'https://relicmarket.vercel.app'
const kv = Object.fromEntries(fs.readFileSync('/workspace/streams/relicmarket/owner-login.txt','utf8').split('\n').filter(Boolean).map(l=>{const i=l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()]}))
const res = {}
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args:['--no-sandbox'] })
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64')
// categories
{ const ctx = await browser.newContext(); const p = await ctx.newPage()
  const out = []
  for (const s of ['antiques-and-historical','automotive-and-transportation','other-collectibles','sports-memorabilia','toys-and-childhood','trading-card-games','vintage-and-retro']) {
    const r = await p.goto(U+'/c/'+s); await p.waitForLoadState('networkidle'); out.push(s+':'+r.status()+':'+((await p.locator('h1').first().textContent())||'').trim())
  }
  res.categories = out
  const sr = await p.goto(U+'/search?q=test'); res.search = sr.status()
  await ctx.close() }
// buyer signup + upload
{ const ctx = await browser.newContext(); const p = await ctx.newPage()
  const stamp = Date.now().toString().slice(-8)
  const email = 'verify-buyer-'+stamp+'@example.com'
  await p.goto(U+'/register'); await p.waitForLoadState('networkidle')
  await p.getByLabel('Name').fill('Verify Buyer'); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill('Verify-'+stamp+'-check-ok')
  await p.getByRole('button', { name: 'Create account' }).click()
  try { await p.getByRole('heading', { name: /things worth keeping/i }).waitFor({timeout:20000}); res.buyerSignup = 'PASS '+email } catch(e) { res.buyerSignup = 'FAIL '+ (await p.locator('.error').allTextContents()).join('|') }
  const cookies = await ctx.cookies(); res.sessionCookie = cookies.some(c=>c.name==='rm_session')
  const up = await ctx.request.post(U+'/api/uploads', { multipart: { file: { name:'verify.png', mimeType:'image/png', buffer: PNG } }, headers:{origin:U} })
  const body = await up.json().catch(()=>({}))
  res.upload = { status: up.status(), key: body.key, contentType: body.contentType, error: body.error }
  if (body.key) { const m = await ctx.request.get(body.key.startsWith('http')?body.key:U+'/api/media/'+body.key); res.mediaFetch = m.status()+' '+m.headers()['content-type'] }
  await ctx.close() }
// owner
{ const ctx = await browser.newContext(); const p = await ctx.newPage()
  await p.goto(U+'/login'); await p.waitForLoadState('networkidle')
  await p.getByLabel('Email').fill(kv.email); await p.getByLabel('Password').fill(kv.password)
  await p.getByRole('button', { name: 'Enter' }).click()
  await p.waitForLoadState('networkidle'); await p.waitForTimeout(2000)
  await p.goto(U+'/admin'); await p.waitForLoadState('networkidle')
  const h = await p.getByRole('heading', { name: 'House ledger' }).count()
  res.ownerAdmin = h ? 'PASS (House ledger visible, owner fee form: '+ (await p.getByText(/commission/i).count()>0) +')' : 'FAIL: '+((await p.locator('body').innerText()).slice(0,120))
  await ctx.close() }
await browser.close()
console.log(JSON.stringify(res,null,1))
