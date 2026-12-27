'use strict';
// All encoding runs in the browser. No signature/thumb image is sent to the server.
const PhotoExport = (() => {
  function blob(canvas, type, quality) {
    return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not encode image.')), type, quality));
  }
  function splice(bytes, offset, remove, inserted) {
    const out = new Uint8Array(bytes.length - remove + inserted.length);
    out.set(bytes.subarray(0, offset)); out.set(inserted, offset);
    out.set(bytes.subarray(offset + remove), offset + inserted.length);
    return out;
  }
  function jfif(bytes, dpi) {
    if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error('Browser did not generate JPEG.');
    // Set density on an existing JFIF APP0, or insert a standard JFIF header.
    const app = new Uint8Array([255,224,0,16,74,70,73,70,0,1,1,1,dpi>>8,dpi&255,dpi>>8,dpi&255,0,0]);
    if (bytes[2] === 255 && bytes[3] === 224 && bytes[6] === 74 && bytes[7] === 70 && bytes[8] === 73 && bytes[9] === 70 && bytes[10] === 0 && bytes.length >= 20) {
      bytes[13] = 1; bytes[14] = bytes[16] = dpi >> 8; bytes[15] = bytes[17] = dpi & 255;
      return bytes;
    }
    return splice(bytes, 2, 0, app);
  }
  function crc32(bytes) {
    let crc = -1;
    for (const n of bytes) {
      crc ^= n;
      for (let j=0;j<8;j++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    return (crc ^ -1) >>> 0;
  }
  function pngDensity(bytes, dpi) {
    const data = new Uint8Array(21), view = new DataView(data.buffer);
    view.setUint32(0, 9); data.set([112,72,89,115],4);
    const ppm = Math.round(dpi / .0254);
    view.setUint32(8,ppm); view.setUint32(12,ppm); data[16] = 1;
    view.setUint32(17,crc32(data.subarray(4,17)));
    let pos = 8, insert = 33;
    const src = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    while (pos+12 <= bytes.length) {
      const length = src.getUint32(pos), end = pos+12+length;
      if (end > bytes.length) break;
      const name = String.fromCharCode(...bytes.subarray(pos+4,pos+8));
      if (name === 'pHYs') return splice(bytes,pos,end-pos,data);
      if (name === 'IHDR') insert = end;
      if (name === 'IDAT') break;
      pos = end;
    }
    return splice(bytes,insert,0,data);
  }
  // Optional standards-compliant JPEG comment padding. No image pixels change.
  function padJpeg(bytes, min, max) {
    let remaining = min - bytes.length;
    if (remaining <= 0) return bytes;
    if (remaining < 4) remaining = 4;
    if (bytes.length + remaining > max) return bytes;
    const chunks = [];
    while (remaining) {
      let count = Math.min(65537,remaining);
      if (remaining-count > 0 && remaining-count < 4) count -= 4-(remaining-count);
      const segment = new Uint8Array(count).fill(32);
      segment[0]=255; segment[1]=254; segment[2]=(count-2)>>8; segment[3]=(count-2)&255;
      chunks.push(segment); remaining-=count;
    }
    const padding = new Uint8Array(chunks.reduce((n,c)=>n+c.length,0));
    let offset=0; for (const chunk of chunks) {padding.set(chunk,offset);offset+=chunk.length;}
    // Insert following JFIF APP0 rather than before it.
    const start = bytes[2]===255 && bytes[3]===224 ? 4 + (bytes[4]<<8 | bytes[5]) : 2;
    return splice(bytes,start,0,padding);
  }
  async function png(canvas,dpi) {
    const raw = await blob(canvas,'image/png');
    return new Blob([pngDensity(new Uint8Array(await raw.arrayBuffer()),dpi)],{type:'image/png'});
  }
  async function jpg(canvas,dpi,min,max,pad=false,signal) {
    const encode = async quality => {
      if (signal?.aborted) throw new DOMException('Aborted','AbortError');
      const raw = await blob(canvas,'image/jpeg',quality);
      return jfif(new Uint8Array(await raw.arrayBuffer()),dpi);
    };
    let best = await encode(1), padded = false;
    if (best.length > max) {
      let lo=.15, hi=1, candidate=await encode(lo);
      if (candidate.length > max) return {blob:new Blob([candidate],{type:'image/jpeg'}),ok:false,padded:false};
      best=candidate;
      for(let i=0;i<8;i++) {
        const mid=(lo+hi)/2, attempt=await encode(mid);
        if (attempt.length <= max) {best=attempt;lo=mid;} else hi=mid;
      }
    }
    if (pad && best.length<min) {
      const paddedBytes=padJpeg(best,min,max);
      padded=paddedBytes.length>best.length;best=paddedBytes;
    }
    return {blob:new Blob([best],{type:'image/jpeg'}),ok:best.length>=min&&best.length<=max,padded};
  }
  return {png,jpg};
})();
