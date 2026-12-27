// U2NETP uses 320×320 RGB, NCHW float32 and ImageNet channel normalization.
// Reference: https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py
const side=320,pixels=side*side;
export function prepareInput(rgba){
  if(rgba.length!==pixels*4)throw new Error('Invalid input dimensions');
  let max=0;
  for(let i=0;i<rgba.length;i+=4)max=Math.max(max,rgba[i],rgba[i+1],rgba[i+2]);
  max=Math.max(max,1);
  const mean=[.485,.456,.406],std=[.229,.224,.225],data=new Float32Array(pixels*3);
  for(let i=0;i<pixels;i++)for(let c=0;c<3;c++)data[c*pixels+i]=(rgba[i*4+c]/max-mean[c])/std[c];
  return data;
}
export function normalizeMask(data){
  if(data.length!==pixels)throw new Error('Unexpected model output');
  let min=Infinity,max=-Infinity;
  for(const n of data){if(!Number.isFinite(n))throw new Error('Invalid model output');min=Math.min(min,n);max=Math.max(max,n);}
  if(max-min<1e-8)throw new Error('No meaningful segmentation mask');
  const out=new Uint8ClampedArray(pixels);
  for(let i=0;i<pixels;i++)out[i]=Math.round(255*(data[i]-min)/(max-min));
  return out;
}
