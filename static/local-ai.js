'use strict';
// Only loaded by the static Pages build. No upload API is used.
const PhotoLocalAI = (() => {
  const workerURL = new URL('local-ai-worker.mjs', document.currentScript.src);
  let worker;
  function mask(image,signal,onStage,crop,mode="precision",point=[.5,.43]) {
    return new Promise((resolve,reject)=>{
      if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
      const canvas=document.createElement('canvas');const x=Math.max(0,crop?.x||0),y=Math.max(0,crop?.y||0);
      const w=Math.min(image.naturalWidth-x,crop?.width||image.naturalWidth),h=Math.min(image.naturalHeight-y,crop?.height||image.naturalHeight);
      const scale=Math.min(1,768/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
      const W=canvas.width,H=canvas.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);ctx.imageSmoothingQuality='high';ctx.drawImage(image,x,y,w,h,0,0,W,H);
      const rgba=ctx.getImageData(0,0,W,H).data;
      canvas.width=canvas.height=0;
      try {worker ||= new Worker(workerURL,{type:'module'});}
      catch {reject(new Error('This browser cannot start local AI. Choose Keep original or try a current browser.'));return;}
      const active=worker;
      const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);active.removeEventListener('message',receive);active.removeEventListener('error',failed);};
      const stop=(error)=>{cleanup();active.terminate();if(worker===active)worker=null;reject(error);};
      const abort=()=>stop(new DOMException('Aborted','AbortError'));
      const failed=()=>stop(new Error('Local AI could not start. Try a current browser or choose Keep original.'));
      const receive=event=>{
        if(event.data?.stage){onStage?.(event.data.stage);return;}
        if(event.data?.error){stop(new Error(event.data.error));return;}
        try{
          const alpha=new Uint8ClampedArray(event.data.alpha);
          if(alpha.length!==W*H)throw new Error('Unexpected mask size');
          const mask=document.createElement('canvas');mask.width=W;mask.height=H;
          const m=mask.getContext('2d'),pixels=m.createImageData(W,H);
          for(let i=0;i<alpha.length;i++){pixels.data[i*4]=255;pixels.data[i*4+1]=255;pixels.data[i*4+2]=255;pixels.data[i*4+3]=alpha[i];}
          m.putImageData(pixels,0,0);
          mask.cropKey=crop?[crop.x,crop.y,crop.width,crop.height].join(':'):undefined;
          mask.method=event.data.method;
          if(event.data.delta){
            const d=document.createElement('canvas');d.width=W;d.height=H;
            d.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(event.data.delta),W,H),0,0);mask.edgeDelta=d;
          }
          cleanup();resolve(mask);
        }catch{failed();}
      };
      const timer=setTimeout(()=>stop(new Error('Local background detection timed out. Try again or choose Keep original.')),(mode==="precision"?300000:180000));
      active.addEventListener('message',receive);active.addEventListener('error',failed);
      signal.addEventListener('abort',abort,{once:true});
      try{active.postMessage({rgba:rgba.buffer,width:W,height:H,mode,point},[rgba.buffer]);}catch{failed();}
    });
  }
  return {mask};
})();
