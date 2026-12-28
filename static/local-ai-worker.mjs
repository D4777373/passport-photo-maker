import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import {prepareInput,normalizeMask} from './local-ai-math.mjs';
import {resize,refine,decontaminate,clamp} from './portrait-refine.mjs';

ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
ort.env.wasm.wasmPaths=new URL('../vendor/ort/',import.meta.url).href;
const sessions=new Map();
const stage=text=>self.postMessage({stage:text});
async function load(name){
  if(!sessions.has(name))sessions.set(name,await ort.InferenceSession.create(new URL('../models/'+name+'.onnx',import.meta.url).href,{executionProviders:['wasm']}));
  return sessions.get(name);
}
function dispose(outputs){for(const t of Object.values(outputs||{}))t.dispose?.();}
function imageRGBA(rgba,w,h,W,H){
  const src=new OffscreenCanvas(w,h),dst=new OffscreenCanvas(W,H);
  src.getContext('2d').putImageData(new ImageData(rgba,w,h),0,0);
  const x=dst.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(src,0,0,W,H);
  return x.getImageData(0,0,W,H).data;
}
function nchw(rgba,w,h,W,H,mean,std){
  const data=new Float32Array(W*H*3),n=W*H;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let c=0;c<3;c++)data[c*n+y*W+x]=(rgba[(y*w+x)*4+c]/255-mean[c])/std[c];
  return new ort.Tensor('float32',data,[1,3,H,W]);
}
async function runSingle(session,input){
  let output;
  try{output=await session.run({[session.inputNames[0]]:input});const t=output[session.outputNames[0]];return {data:Float32Array.from(t.data),dims:t.dims.slice()};}
  finally{input.dispose?.();dispose(output);}
}
async function modnet(rgba,w,h){
  const m=await load('modnet'),factor=Math.min(512/Math.min(w,h),768/Math.max(w,h));
  const W=Math.max(32,Math.round(w*factor/32)*32),H=Math.max(32,Math.round(h*factor/32)*32);
  // Dynamic portrait dimensions, multiples of 32; cap working resolution for mobile.
  const input=nchw(imageRGBA(rgba,w,h,W,H),W,H,W,H,[.5,.5,.5],[.5,.5,.5]);
  const out=await runSingle(m,input),oh=out.dims.at(-2),ow=out.dims.at(-1);
  if(!ow||!oh||out.data.length!==ow*oh||out.data.some(x=>!Number.isFinite(x)))throw Error('Invalid MODNet mask');
  return resize(Float32Array.from(out.data,clamp),ow,oh,w,h);
}
async function sam(rgba,w,h,point){
  const e=await load('slimsam-encoder'),d=await load('slimsam-decoder');
  const scale=1024/Math.max(w,h),W=Math.round(w*scale),H=Math.round(h*scale);
  const input=nchw(imageRGBA(rgba,w,h,W,H),W,H,1024,1024,[.485,.456,.406],[.229,.224,.225]);
  let embedding,output,points,labels;
  try{
    embedding=await e.run({[e.inputNames[0]]:input});
    points=new ort.Tensor('float32',Float32Array.of(point[0]*W,point[1]*H),[1,1,1,2]);
    const labelType=d.inputMetadata?.find?.(x=>x.name==='input_labels')?.type;
    labels=labelType==='float32'?new ort.Tensor('float32',Float32Array.of(1),[1,1,1]):labelType==='int32'?new ort.Tensor('int32',Int32Array.of(1),[1,1,1]):new ort.Tensor('int64',BigInt64Array.of(1n),[1,1,1]);
    const feeds={...embedding,input_points:points,input_labels:labels};
    output=await d.run(Object.fromEntries(d.inputNames.map(name=>[name,feeds[name]])));
    const scores=output.iou_scores, masks=output.pred_masks;
    if(!scores||!masks)throw Error('Unexpected SlimSAM outputs');
    const mh=masks.dims.at(-2),mw=masks.dims.at(-1),n=mh*mw,k=scores.data.length;
    if(masks.data.length!==n*k||!k)throw Error('Unexpected SlimSAM shape');
    // Score candidates using predicted IoU plus central subject coverage, not just face pixels.
    let best=null,bestScore=-Infinity;
    for(let i=0;i<k;i++){
      const raw=Float32Array.from(masks.data.slice(i*n,(i+1)*n),v=>v>0?1:0);
      const croppedW=Math.max(1,Math.round(mw*W/1024)),croppedH=Math.max(1,Math.round(mh*H/1024));
      const cropped=new Float32Array(croppedW*croppedH);
      for(let y=0;y<croppedH;y++)cropped.set(raw.subarray(y*mw,y*mw+croppedW),y*croppedW);
      const mask=resize(cropped,croppedW,croppedH,w,h);
      const at=(x,y)=>mask[Math.min(h-1,Math.floor(y*h))*w+Math.min(w-1,Math.floor(x*w))];
      const area=mask.reduce((a,b)=>a+b,0)/mask.length;
      const score=Number(scores.data[i])+.22*at(point[0],Math.min(.85,point[1]+.25))-.35*(area>.9?1:0);
      if(area>.025&&area<.96&&at(...point)>.3&&score>bestScore){best=mask;bestScore=score;}
    }
    if(!best)return null;
    return best;
  }finally{input.dispose?.();points?.dispose?.();labels?.dispose?.();dispose(embedding);dispose(output);}
}
async function fast(rgba,w,h){
  const m=await load('u2netp');
  const out=await runSingle(m,new ort.Tensor('float32',prepareInput(imageRGBA(rgba,w,h,320,320)),[1,3,320,320]));
  return resize(Float32Array.from(normalizeMask(out.data),x=>x/255),320,320,w,h);
}
self.onmessage=async({data})=>{
  try{
    const {width:w,height:h,mode,point,strict=false}=data,rgba=new Uint8ClampedArray(data.rgba);
    let matte,subject=null,method='U2NETP + edge refinement';
    if(mode==='precision'){
      try{stage('1/4 · SlimSAM: selecting the person');subject=await sam(rgba,w,h,point);}
      catch(err){if(strict)throw err;stage('Subject selection unavailable; trying portrait matting');}
      try{stage('2/4 · MODNet: detecting hair and fine details');matte=await modnet(rgba,w,h);method=subject?'SlimSAM + MODNet + edge refinement':'MODNet + edge refinement (subject selection unavailable)';}
      catch(err){if(strict)throw err;stage('Portrait matting unavailable; using lightweight fallback');}
    }
    if(!matte){stage('Lightweight background detection');matte=await fast(rgba,w,h);if(mode==='precision')method='U2NETP fallback + edge refinement';}
    // A small face-only SAM selection must not discard most of the portrait.
    if(subject){let total=0,overlap=0;for(let i=0;i<matte.length;i++){total+=matte[i];overlap+=matte[i]*subject[i];}
      if(overlap/Math.max(1,total)<.25){subject=null;method=method.replace('SlimSAM + ','')+' (subject mask rejected)';}}
    stage('3/4 · Cleaning isolated regions and refining contours');
    const alpha=refine(rgba,matte,subject,w,h);
    stage('4/4 · Removing old background colour from soft edges');
    const clean=decontaminate(rgba,alpha,w,h);
    const delta=new Uint8ClampedArray(clean.length);
    // Signed RGB correction encoded around 128; alpha marks affected edges.
    for(let i=0;i<alpha.length;i++){let changed=false;for(let c=0;c<3;c++){const diff=clean[4*i+c]-rgba[4*i+c];delta[4*i+c]=128+diff;changed ||= diff!==0;}delta[4*i+3]=changed?255:0;}
    self.postMessage({alpha:alpha.buffer,delta:delta.buffer,method},[alpha.buffer,delta.buffer]);
  }catch(err){self.postMessage({error:data.strict?String(err):'Local AI could not finish. Try Fast mode or keep the original background.'});}
};
