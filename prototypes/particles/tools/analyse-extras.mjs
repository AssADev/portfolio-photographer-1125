import fs from 'node:fs';
import { AutoModel, AutoProcessor, RawImage, pipeline } from '@huggingface/transformers';
const gal=JSON.parse(fs.readFileSync('../crawl/gal.json','utf8'));
const urls=fs.readFileSync('../crawl/urls.txt','utf8').trim().split('\n');
const data=JSON.parse(fs.readFileSync('data.json','utf8'));
const picks=[41,10,1,2,37,8,3,24,22,29,11,20,19,27,28,7,30,26,23,12,15,21,25,14,18,6,40];
const stem=u=>u.split('/').pop().replace(/\.\w+$/,'').replace(/[-_]?\d+$/,'').replace(/-\d\d-\d\d-\d{4}$/,'');
const num=u=>+(u.match(/(\d+)\.\w+$/)?.[1]??0);
const jobs=[];const plan={};
picks.forEach((n,k)=>{const c=urls[n-1],s=stem(c),id=String(k+1).padStart(2,'0');
 const l=gal[data[k].slug].filter(u=>stem(u)===s&&u.split('/')[6]!==c.split('/')[6]).slice(0,4);
 plan[id]=l; l.forEach((u,i)=>jobs.push([`x${id}-${i+2}`,u]));});
jobs.push(['bio1','https://a.storyblok.com/f/288551152630796/3461x5192/7f35e99499/biography-primary.jpg'],['bio2','https://a.storyblok.com/f/288551152630796/960x1440/962ccd7c55/biography-secondary.jpg']);
fs.writeFileSync('extras.json',JSON.stringify(plan,null,1));
console.log(Object.entries(plan).map(([k,v])=>k+':'+v.length).join(' '),'total',jobs.length);
if(process.argv[2]==='dry')process.exit();
// downloads
await Promise.all([0,1,2,3].map(async w=>{for(let i=w;i<jobs.length;i+=4){const [f,u]=jobs[i];if(fs.existsSync(`src/${f}.jpg`))continue;const [,a,b]=u.match(/\/(\d+)x(\d+)\//).map(Number);
 fs.writeFileSync(`src/${f}.jpg`,Buffer.from(await (await fetch(`${u}/m/${a>b?1500:1000}x0/filters:format(jpeg):quality(90)`)).arrayBuffer()));}}));
console.log('downloaded');
const depth=await pipeline('depth-estimation','onnx-community/depth-anything-v2-small',{dtype:'fp32'});
const seg=await AutoModel.from_pretrained('onnx-community/BiRefNet_lite-ONNX',{dtype:'fp32'});
const proc=await AutoProcessor.from_pretrained('onnx-community/BiRefNet_lite-ONNX');
for(const [f] of jobs.reverse()){ if(fs.existsSync(`out/${f}-m.png`))continue;
 const t=Date.now();const img=await RawImage.read(`src/${f}.jpg`);
 const d=await depth(img);await d.depth.save(`out/${f}-d.png`);
 const {pixel_values}=await proc(img);const o=await seg({input_image:pixel_values});
 const m=await RawImage.fromTensor((o.output_image??Object.values(o)[0])[0].sigmoid().mul(255).to('uint8')).resize(img.width,img.height);
 await m.save(`out/${f}-m.png`);console.log(f,Date.now()-t,'ms');}
