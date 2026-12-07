const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright'),babel=require('@babel/core');
const {harness}=require('./backend-harness.cjs');
(async()=>{
 const source=fs.readFileSync('index.html','utf8');const jsx=source.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/)[1];
 const compiled=babel.transformSync(jsx,{presets:[['@babel/preset-react',{runtime:'classic'}]]}).code;
 const html=source.replace(/<script[^>]*src="https:[^>]*><\/script>/g,'').replace('<div id="root"></div>','<div id="root"></div><script src="/react.js"></script><script src="/react-dom.js"></script>').replace(/<script type="text\/babel"[^>]*>[\s\S]*?<\/script>/,'<script src="/app.js"></script>');
 const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 try{for(const who of ['admin','member','other']){
  const h=harness(),email=who+'@engineering.upenn.edu';h.order({id:'placed',item:'Placed order'});h.order({id:'pending',item:'Pending order',status:'Pending'});h.order({id:'approved',item:'Approved order',status:'Approved'});
  const context=await browser.newContext({viewport:{width:1200,height:900}}),page=await context.newPage();page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const token='test.'+Buffer.from(JSON.stringify({email,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.sig';
  await page.addInitScript(({email,token})=>localStorage.setItem('labtrack_user',JSON.stringify({email,token,name:email})),{email,token});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname==='script.google.com'){
    if(route.request().method()==='POST'){const b=JSON.parse(route.request().postData());return route.fulfill({json:h.post(b.action,{...b,token:email}),headers:{'access-control-allow-origin':'*'}});}
    return route.fulfill({json:h.context.doGet({parameter:{token:email}}),headers:{'access-control-allow-origin':'*'}});
   }
   if(u.hostname!=='localhost')return route.abort();
   const files={'/react.js':'node_modules/react/umd/react.development.js','/react-dom.js':'node_modules/react-dom/umd/react-dom.development.js','/client-state.js':'client-state.js','/auth-session.js':'auth-session.js','/image-catalog.js':'image-catalog.js'};
   if(u.pathname==='/release.json')return route.fulfill({json:require('../release.json')});
   if(files[u.pathname])return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(files[u.pathname],'utf8')});
   return route.fulfill({contentType:u.pathname==='/app.js'?'application/javascript':'text/html',body:u.pathname==='/app.js'?compiled:html});
  });
  await page.goto('http://localhost:4173/');await page.waitForTimeout(500);if(errors.length)throw Error(JSON.stringify(errors));await page.getByRole('button',{name:/Order Requests/}).click();await page.locator('[data-order-id="placed"]').waitFor();
  const placed=page.locator('[data-order-id="placed"]'),pending=page.locator('[data-order-id="pending"]'),approved=page.locator('[data-order-id="approved"]');
  assert.equal(await placed.getByRole('button',{name:'Mark Received'}).count(),who==='other'?0:1);assert.equal(await placed.getByRole('button',{name:'Cancel order'}).count(),0);
  for(const card of [pending,approved])assert.equal(await card.getByRole('button',{name:'Cancel order'}).count(),who==='other'?0:1);
  assert.equal(await approved.getByRole('button',{name:'Ordered →',exact:true}).count(),who==='admin'?1:0);
  if(who!=='other'){
   await placed.getByRole('button',{name:'Mark Received'}).click();let modal=page.getByRole('dialog',{name:'Receive order'});
   assert.equal(await modal.locator('option[value="none"]').count(),who==='admin'?1:0);
   if(who==='admin'){await modal.getByLabel('Add to inventory').selectOption('none');assert.equal(await modal.getByLabel('Location (required)',{exact:true}).count(),0);}
   else await modal.getByLabel('Location (required)',{exact:true}).fill('Member shelf');
   await page.screenshot({path:'test-results/receive-'+who+'.png',fullPage:true,animations:'disabled'});
   await modal.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(h.rows('Receipts').length,0);
   await placed.getByRole('button',{name:'Mark Received'}).click();modal=page.getByRole('dialog',{name:'Receive order'});
   if(who==='admin')await modal.getByLabel('Add to inventory').selectOption('none');else await modal.getByLabel('Location (required)',{exact:true}).fill('Member shelf');
   await modal.getByRole('button',{name:'Confirm receipt'}).click();await modal.waitFor({state:'hidden'});assert.equal(h.rows('Receipts').length,1);assert.equal(h.rows('Items').length,who==='admin'?0:1);
   await pending.getByRole('button',{name:'Cancel order'}).click();let confirm=page.getByRole('dialog',{name:'Confirm Action'});await confirm.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(h.rows('Orders').find(o=>o.id==='pending').status,'Pending');
   await pending.getByRole('button',{name:'Cancel order'}).click();confirm=page.getByRole('dialog',{name:'Confirm Action'});h.fault.batch=true;await confirm.getByRole('button',{name:'Confirm',exact:true}).click();await confirm.getByRole('alert').waitFor();assert.equal(h.rows('Orders').find(o=>o.id==='pending').status,'Pending');h.fault.batch=false;await confirm.getByRole('button',{name:'Confirm',exact:true}).click();await confirm.waitFor({state:'hidden'});assert.equal(h.rows('Orders').find(o=>o.id==='pending').status,'Cancelled');assert.equal(await pending.count(),0);
   await page.reload();await page.getByRole('button',{name:/Order Requests/}).click();await page.getByText('Cancelled',{exact:true}).waitFor();
   await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:'test-results/orders-'+who+'-mobile.png',fullPage:true,animations:'disabled'});
  }
  assert.deepEqual(errors,[]);await context.close();
 }console.log('Order browser workflows passed for admin, requester and unrelated member.');}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
