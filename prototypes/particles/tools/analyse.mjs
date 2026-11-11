import fs from 'node:fs';
import sharp from 'sharp';
import { AutoModel, AutoProcessor, RawImage, pipeline } from '@huggingface/transformers';
const urls=fs.readFileSync('../crawl/urls.txt','utf8').trim().split('\n');
const pick=process.argv[2]?process.argv[2].split(',').map(Number):[41,10,1,2,37,8,3,36,22,35,11,20,19,46,28,7,30,26,23,12,15,21,25,14,39,43,40,5,4,24,29,18,27,31,6];
console.time('load');
const depth=await pipeline('depth-estimation','onnx-community/depth-anything-v2-small',{dtype:'fp32'});
const seg=await AutoModel.from_pretrained('onnx-community/BiRefNet_lite-ONNX',{dtype:'fp32'});
const proc=await AutoProcessor.from_pretrained('onnx-community/BiRefNet_lite-ONNX');
console.timeEnd('load');
for(const n of pick){
 const f=`src/${n}.jpg`;
 if(!fs.existsSync(f)){const u=urls[n-1];const [,w,h]=u.match(/\/(\d+)x(\d+)\//).map(Number);
  fs.writeFileSync(f,Buffer.from(await (await fetch(`${u}/m/${w>h?1500:1000}x0/filters:format(jpeg):quality(90)`)).arrayBuffer()));}
 if(fs.existsSync(`out/${n}-m.png`))continue;
 const t=Date.now();const img=await RawImage.read(f);
 const d=await depth(img);await d.depth.save(`out/${n}-d.png`);
 const {pixel_values}=await proc(img);
 const o=await seg({input_image:pixel_values});
 const m=await RawImage.fromTensor((o.output_image??Object.values(o)[0])[0].sigmoid().mul(255).to('uint8')).resize(img.width,img.height);
 await m.save(`out/${n}-m.png`);
 console.log(n,Date.now()-t,'ms');
}
