'use strict';
const assert = require('node:assert/strict');
const {parseSize,pixelDimensions,convertDimensions,coverRatio}=require('../static/geometry.js');
const cases=[
  ['3.5 × 4.5 cm',300,[413,531]],
  ['35 x 45 mm',300,[413,531]],
  ['2 × 2 inches',300,[600,600]],
  ['2" x 2"',300,[600,600]],
  ['4 x 6 in',300,[1200,1800]],
  ['6 cm x 2 cm',300,[709,236]],
  ['200 × 230 px',300,[200,230]],
  ['.5 x 1 in',300,[150,300]],
  ['240 x 240 px',200,[240,240]]
];
for(const [input,dpi,expected] of cases){
  const parsed=parseSize(input,dpi);
  assert.ok(parsed,input);
  assert.deepEqual(pixelDimensions(parsed.w,parsed.h,parsed.unit,dpi),expected,input);
}
for(const input of ['35 x 45','3.5 cm x 45 mm','0 x 45 mm','2.5 x 2 px','1000 × 2000 cm','a x b mm','1e999 x 2 cm','2x2in extra']) assert.equal(parseSize(input,300),null,input);
assert.equal(parseSize('4 x 6 in',600),null);
const prior={unit:'cm',w:3.5,h:4.5,d:300,pw:413,ph:531};
assert.deepEqual(convertDimensions(prior,'mm'),['35','45']);
assert.deepEqual(convertDimensions(prior,'px'),[413,531]);
assert.deepEqual(pixelDimensions(...convertDimensions(prior,'in').map(Number),'in',300),[413,531]);
assert.equal(coverRatio({width:300,height:400},{naturalWidth:600,naturalHeight:1000}),.5);
assert.equal(coverRatio({width:400,height:300},{naturalWidth:1000,naturalHeight:600}),.5);
console.log('V5 geometry tests passed: parsing, exact unit conversion, output limits, cover zoom.');
