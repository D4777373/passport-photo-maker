import assert from 'node:assert/strict';
import {box,resize,clean,refine,decontaminate} from '../static/portrait-refine.mjs';
const w=80,h=80,n=w*h;
assert.deepEqual(Array.from(resize(Float32Array.of(1),1,1,2,2)),[1,1,1,1]);
assert.ok(box(new Float32Array(n).fill(.5),w,h,4).every(x=>x===.5));
const rgb=new Uint8ClampedArray(n*4),matte=new Float32Array(n),subject=new Float32Array(n);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
 const i=y*w+x,isPerson=x>=20&&x<45&&y>=15&&y<70,isOther=x>=55&&x<70&&y>=15&&y<70;
 rgb.set(isPerson?[180,80,70,255]:[20,150,200,255],i*4);
 matte[i]=isPerson||isOther?1:0;subject[i]=isPerson?1:0;
}
matte[1]=.6;assert.equal(clean(matte,w,h)[1],0);
const alpha=refine(rgb,matte,subject,w,h);
assert.equal(alpha[40*w+30],255);
assert.equal(alpha[40*w+60],0);
assert.equal(alpha[0],0);
const soft=new Uint8ClampedArray(alpha);soft[40*w+20]=128;
const corrected=decontaminate(rgb,soft,w,h);
assert.deepEqual(corrected.slice((40*w+30)*4,(40*w+30)*4+4),rgb.slice((40*w+30)*4,(40*w+30)*4+4));
assert.notDeepEqual(corrected.slice((40*w+20)*4,(40*w+20)*4+3),rgb.slice((40*w+20)*4,(40*w+20)*4+3));
console.log('V9 refinement tests passed: resize, constant box filter, isolated island, subject gating, white-background alpha, edge-only colour correction.');
