'use strict';
// Only loaded by the static Pages build. No upload API is used.
const PhotoLocalAI = (() => {
  const workerURL = new URL('local-ai-worker.mjs', document.currentScript.src);
  let worker;
  function mask(image,signal,onStage) {
    return new Promise((resolve,reject)=>{
      if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
      const canvas=document.createElement('canvas');canvas.width=canvas.height=320;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.fillStyle='#fff';ctx.fillRect(0,0,320,320);ctx.imageSmoothingQuality='high';ctx.drawImage(image,0,0,320,320);
      const rgba=ctx.getImageData(0,0,320,320).data;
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
          if(alpha.length!==320*320)throw new Error('Unexpected mask size');
          const mask=document.createElement('canvas');mask.width=mask.height=320;
          const m=mask.getContext('2d'),pixels=m.createImageData(320,320);
          for(let i=0;i<alpha.length;i++){pixels.data[i*4]=255;pixels.data[i*4+1]=255;pixels.data[i*4+2]=255;pixels.data[i*4+3]=alpha[i];}
          m.putImageData(pixels,0,0);cleanup();resolve(mask);
        }catch{failed();}
      };
      const timer=setTimeout(()=>stop(new Error('Local background detection timed out. Try again or choose Keep original.')),180000);
      active.addEventListener('message',receive);active.addEventListener('error',failed);
      signal.addEventListener('abort',abort,{once:true});
      try{active.postMessage(rgba.buffer,[rgba.buffer]);}catch{failed();}
    });
  }
  return {mask};
})();
