// Bounded, deterministic post-processing; masks use floats in [0,1].
export const clamp=x=>Math.max(0,Math.min(1,x));
export function resize(src,w,h,W,H){
  const out=new Float32Array(W*H);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const xx=Math.max(0,Math.min(w-1,(x+.5)*w/W-.5)), yy=Math.max(0,Math.min(h-1,(y+.5)*h/H-.5));
    const a=Math.floor(xx),b=Math.floor(yy),u=xx-a,v=yy-b,c=Math.min(a+1,w-1),d=Math.min(b+1,h-1);
    out[y*W+x]=(src[b*w+a]*(1-u)+src[b*w+c]*u)*(1-v)+(src[d*w+a]*(1-u)+src[d*w+c]*u)*v;
  }return out;
}
export function box(src,w,h,r){
  const stride=w+1,s=new Float64Array(stride*(h+1)),out=new Float32Array(w*h);
  for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){row+=src[y*w+x];s[(y+1)*stride+x+1]=s[y*stride+x+1]+row;}}
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const l=Math.max(0,x-r),t=Math.max(0,y-r),R=Math.min(w,x+r+1),B=Math.min(h,y+r+1);
    out[y*w+x]=(s[B*stride+R]-s[t*stride+R]-s[B*stride+l]+s[t*stride+l])/((R-l)*(B-t));
  }return out;
}
// Remove tiny islands only; never delete a large disconnected lock of hair or garment.
export function clean(alpha,w,h){
  const seen=new Uint8Array(w*h),q=new Int32Array(w*h),out=alpha.slice(),min=Math.max(3,Math.round(w*h*.0005));
  for(let i=0;i<alpha.length;i++)if(!seen[i]&&alpha[i]>.18){
    let head=0,end=1;q[0]=i;seen[i]=1;let strong=false;
    while(head<end){const j=q[head++],x=j%w,y=Math.floor(j/w);strong ||= alpha[j]>.9;
      for(const k of [x?j-1:-1,x<w-1?j+1:-1,y?j-w:-1,y<h-1?j+w:-1]){
        if(k>=0&&!seen[k]&&alpha[k]>.18){seen[k]=1;q[end++]=k;}
      }
    }if(end<min&&!strong)for(let j=0;j<end;j++)out[q[j]]=0;
  }return out;
}
export function refine(rgba,matte,subject,w,h){
  const n=w*h, r=Math.max(2,Math.round(Math.max(w,h)*.012));
  // The SAM foreground gate is generous near the outline; MODNet controls soft hair alpha.
  let p=matte.slice();
  if(subject){
    const support=box(subject,w,h,r);
    for(let i=0;i<n;i++)p[i]*=clamp(support[i]*5);
  }
  p=clean(p,w,h);
  const core=Float32Array.from(p,x=>x>.96?1:0),maybe=Float32Array.from(p,x=>x>.04?1:0);
  const inside=box(core,w,h,r),outside=box(maybe,w,h,r);
  // Trimap: only refine uncertain pixels, anchor foreground/background elsewhere.
  const I=new Float32Array(n),II=new Float32Array(n),IP=new Float32Array(n);
  for(let i=0;i<n;i++){I[i]=(rgba[4*i]*.299+rgba[4*i+1]*.587+rgba[4*i+2]*.114)/255;II[i]=I[i]*I[i];IP[i]=I[i]*p[i];}
  const mI=box(I,w,h,r),mP=box(p,w,h,r),mII=box(II,w,h,r),mIP=box(IP,w,h,r);
  const a=new Float32Array(n),b=new Float32Array(n);
  for(let i=0;i<n;i++){a[i]=(mIP[i]-mI[i]*mP[i])/(Math.max(0,mII[i]-mI[i]*mI[i])+.0015);b[i]=mP[i]-a[i]*mI[i];}
  const ma=box(a,w,h,r),mb=box(b,w,h,r);
  const alpha=new Uint8ClampedArray(n);
  for(let i=0;i<n;i++){
    const v=outside[i]<1e-6?0:inside[i]>.99999?1:clamp(.65*p[i]+.35*(ma[i]*I[i]+mb[i]));
    alpha[i]=v<.025?0:v>.985?255:Math.round(v*255);
  }return alpha;
}
// Estimate old background locally. Return an RGB correction only on semi-transparent edges.
export function decontaminate(rgba,alpha,w,h){
  const n=w*h,r=Math.max(4,Math.round(Math.max(w,h)*.025)),weight=Float32Array.from(alpha,a=>a<=12?1:0);
  const count=box(weight,w,h,r),out=new Uint8ClampedArray(rgba);
  for(let c=0;c<3;c++){
    const samples=Float32Array.from(weight,(v,i)=>v*rgba[i*4+c]),mean=box(samples,w,h,r);
    for(let i=0;i<n;i++){
      const a=alpha[i]/255;
      if(a<.15||a>.95||count[i]<.08)continue;
      const original=rgba[i*4+c],bg=mean[i]/count[i],estimate=Math.max(0,Math.min(255,(original-(1-a)*bg)/a));
      out[i*4+c]=original+.5*(estimate-original);
    }
  }
  return out;
}
