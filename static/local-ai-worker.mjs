import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import {prepareInput, normalizeMask} from './local-ai-math.mjs';

ort.env.wasm.numThreads=1; // Pages does not provide cross-origin isolation.
ort.env.wasm.proxy=false;
ort.env.wasm.wasmPaths=new URL('../vendor/ort/',import.meta.url).href;
let session;
self.onmessage=async ({data})=>{
  try{
    if(!session){
      self.postMessage({stage:'Loading the lightweight AI model'});
      session=await ort.InferenceSession.create(new URL('../models/u2netp.onnx',import.meta.url).href,{executionProviders:['wasm']});
    }
    self.postMessage({stage:'Detecting the background on your device'});
    const input=new ort.Tensor('float32',prepareInput(new Uint8ClampedArray(data)),[1,3,320,320]);
    let outputs;
    try{
      outputs=await session.run({[session.inputNames[0]]:input});
      const output=outputs[session.outputNames[0]];
      const alpha=normalizeMask(output.data);
      self.postMessage({alpha:alpha.buffer},[alpha.buffer]);
    }finally{
      input.dispose?.();if(outputs)for(const item of Object.values(outputs))item.dispose?.();
    }
  }catch{
    self.postMessage({error:'Local AI could not finish. Try a current browser, close other tabs, or use Keep original.'});
  }
};
