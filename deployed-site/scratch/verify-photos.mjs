
import { chromium } from '/workspace/streams/relicmarket/app/node_modules/@playwright/test/index.mjs'
const U='https://relicmarket.vercel.app'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64')
const res={}
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args:['--no-sandbox'] })
const ctx = await browser.newContext(); const p = await ctx.newPage()
const stamp = Date.now().toString().slice(-8)
await p.goto(U+'/register'); await p.waitForLoadState('networkidle')
await p.getByLabel('Name').fill('Verify Seller'); await p.getByLabel('Email').fill('verify-seller-'+stamp+'@example.com'); await p.getByLabel('Password').fill('Verify-'+stamp+'-check-ok')
await p.getByRole('checkbox', { name: 'I want to sell' }).check(); await p.getByLabel('Shop name').fill('Verify Shop '+stamp)
await p.getByRole('button', { name: 'Create account' }).click()
await p.getByRole('heading', { name: 'List a piece' }).waitFor({timeout:20000}); await p.waitForLoadState('networkidle')
const title='VERIFY photo test '+stamp
await p.getByLabel('Title').fill(title); await p.getByLabel('Description').fill('Automated photo-display verification listing. Not a real item.')
await p.getByLabel('Category').selectOption({ label: 'Sports memorabilia / Baseball cards' })
await p.getByLabel('Asking price').fill('1.00'); await p.getByLabel('Minimum offer').fill('1'); await p.getByLabel('Ships from').fill('Conroe, TX'); await p.getByLabel('Domestic shipping').fill('1')
await p.getByLabel('Photos').setInputFiles({ name:'photo.png', mimeType:'image/png', buffer: PNG })
await p.getByText('1 photo ready').waitFor({timeout:30000})
await p.getByRole('button', { name: 'Publish' }).click()
await p.getByRole('heading', { name: title }).waitFor({timeout:30000})
res.listingUrl = p.url().replace(U,''); res.title=title
await p.waitForLoadState('networkidle')
const imgs = await p.locator('img').evaluateAll(els=>els.map(e=>({src:e.getAttribute('src'), w:e.naturalWidth, complete:e.complete})))
res.imgs = imgs
const checks=[]
for (const i of imgs.filter(i=>i.src && !i.src.startsWith('data:'))) { const abs=new URL(i.src,U).href; const r = await ctx.request.get(abs,{maxRedirects:0}).catch(e=>null); const f = await ctx.request.get(abs); checks.push({src:i.src, firstHop:r&&r.status(), loc:r&&r.headers()['location'], final:f.status(), ct:f.headers()['content-type']}) }
res.imgChecks = checks
// search/home card
await p.goto(U+'/search?q='+encodeURIComponent(title)); await p.waitForLoadState('networkidle')
const cards = await p.locator('.product-card img').evaluateAll(els=>els.map(e=>({src:e.getAttribute('src'), w:e.naturalWidth})))
res.cardImgs = cards
for (const c of cards) { const f = await ctx.request.get(new URL(c.src,U).href); c.status=f.status(); c.ct=f.headers()['content-type'] }
await browser.close(); console.log(JSON.stringify(res,null,1))
