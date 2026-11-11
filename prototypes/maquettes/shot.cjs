const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--allow-file-access-from-files']});
for(const spec of (process.argv[2]||'le-fil,herbier').split(',')){const [n,w='1440',hh='900',d='2']=spec.split(':');
const p=await b.newPage({viewport:{width:+w,height:+hh},deviceScaleFactor:+d});
await p.goto('file://'+__dirname+'/'+n+'.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(400);
await p.screenshot({path:__dirname+'/rendus/'+n+'.jpg',quality:92,fullPage:n==='projet'});}
await b.close();})();
