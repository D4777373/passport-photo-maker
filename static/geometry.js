'use strict';
// Shared pure geometry and dimension parsing for the UI and tests.
const PhotoGeometry = (() => {
const UNIT_MM = {mm:1, cm:10, in:25.4};
function pixelDimensions(w,h,unit,d) {
  if (!Number.isFinite(w)||!Number.isFinite(h)||!Number.isFinite(d)||d<72||d>600) return null;
  if (unit==='px') {
    if (![w,h].every(v=>Number.isInteger(v)&&v>=16&&v<=2400)) return null;
    return [w,h];
  }
  const factor=UNIT_MM[unit];
  if (!factor||![w,h].every(v=>v*factor>=10-1e-7&&v*factor<=200+1e-7)) return null;
  const pixels=[w,h].map(v=>Math.round(v*factor/25.4*d));
  return pixels.every(v=>v>=16&&v<=2400)?pixels:null;
}
function fmtNumber(n) {return String(Number(n.toFixed(8)));}
function parseSize(input,dpi) {
  const value=input.trim().toLowerCase().replace(/″|"/g,' in');
  const match=value.trim().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|px|inches|inch|in)?\s*[x×*]\s*(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|px|inches|inch|in)?$/i);
  const normalizeUnit=u=>u?.startsWith('in')?'in':u;
  const first=normalizeUnit(match?.[2]), second=normalizeUnit(match?.[4]), unit=second||first;
  if(!match||!unit||(first&&second&&first!==second)) return null;
  const w=Number(match[1]),h=Number(match[3]);
  return pixelDimensions(w,h,unit,dpi)?{w,h,unit}:null;
}
function convertDimensions(prior,unit) {
  const mmW=prior.unit==='px'?prior.pw/prior.d*25.4:prior.w*UNIT_MM[prior.unit];
  const mmH=prior.unit==='px'?prior.ph/prior.d*25.4:prior.h*UNIT_MM[prior.unit];
  return unit==='px'?[prior.pw,prior.ph]:[fmtNumber(mmW/UNIT_MM[unit]),fmtNumber(mmH/UNIT_MM[unit])];
}
function coverRatio(box,canvas) {
  return Math.max(box.width/canvas.naturalWidth,box.height/canvas.naturalHeight);
}
return {UNIT_MM,pixelDimensions,fmtNumber,parseSize,convertDimensions,coverRatio};
})();
if (typeof module!=='undefined' && module.exports) module.exports=PhotoGeometry;
