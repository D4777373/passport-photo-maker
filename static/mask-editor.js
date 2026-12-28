'use strict';
// Non-destructive crop-level alpha-mask editor. No network calls.
const PhotoMaskEditor = (() => {
  const $ = id => document.getElementById(id);
  const canvas = $('mask-preview'), dialog = $('mask-dialog'), scroller = $('mask-scroll');
  const ctx = canvas.getContext('2d');
  const MAX_EDGE = 1200, MAX_HISTORY = 8;
  let source, mask, initial, overlay, hatch, commit, color, stroke = null, cursor = null, undo = [], redo = [];
  const create = (w,h) => Object.assign(document.createElement('canvas'), {width:w,height:h});
  const clone = a => { const b=create(a.width,a.height); b.getContext('2d').drawImage(a,0,0); return b; };
  const snapshot = () => mask.getContext('2d').getImageData(0,0,mask.width,mask.height);
  const restore = pixels => mask.getContext('2d').putImageData(pixels,0,0);
  const brush = () => Number($('mask-brush').value);
  const original = () => $('mask-original').checked;
  const mode = () => $('mask-restore').getAttribute('aria-pressed')==='true'?'restore':'erase';
  const clear = () => {if(overlay){overlay.width=overlay.height=0;}source=mask=initial=overlay=commit=null;undo=[];redo=[];stroke=cursor=null;canvas.width=canvas.height=1;};
  function stripedPattern(context){
    if(!hatch){
      hatch=create(28,28);const h=hatch.getContext('2d');
      h.fillStyle='rgba(0,0,0,.18)';h.fillRect(0,0,28,28);
      // Paired dark and light strokes remain distinct against both light and dark clothing.
      for(let x=-28;x<=28;x+=28){
        h.beginPath();h.moveTo(x,28);h.lineTo(x+28,0);
        h.strokeStyle='#151515';h.lineWidth=9;h.stroke();
        h.strokeStyle='#fff';h.lineWidth=4;h.stroke();
      }
    }
    return context.createPattern(hatch,'repeat');
  }
  function controls(){
    $('mask-undo').disabled=!undo.length; $('mask-redo').disabled=!redo.length;
    $('mask-brush-value').textContent=brush()+' px';
    const view=$('mask-view').value,opacity=$('mask-opacity');
    $('mask-view').disabled=!original();
    opacity.disabled=!original()||view==='mono';
    $('mask-opacity-value').textContent=opacity.value+'%';
    const hint=!original()?'Final background preview.':view==='mono'?'White = kept · black = removed · grey = soft edges.':view==='hatch'?'Striped areas are removed; clear areas are kept. Preview only.':'Tinted areas are removed; clear areas are kept. Preview only.';
    if($('mask-view-hint').textContent!==hint)$('mask-view-hint').textContent=hint;
  }
  function draw(){
    if(!mask)return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,0,0);
    if(!original()){
      ctx.globalCompositeOperation='destination-in';ctx.drawImage(mask,0,0);
      ctx.globalCompositeOperation='destination-over';ctx.fillStyle=color;ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.globalCompositeOperation='source-over';
    }else if($('mask-view').value==='mono'){
      // Mask-only view: retained foreground is white; removed background is black.
      ctx.fillStyle='#000';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(mask,0,0);
    }else{
      // Overlay never modifies source or mask; only removed alpha receives the pattern.
      const view=$('mask-view').value, o=overlay.getContext('2d');
      o.clearRect(0,0,overlay.width,overlay.height);
      o.fillStyle=view==='hatch'?stripedPattern(o):view==='cyan'?'#00d9ff':'#f000e8';
      o.fillRect(0,0,overlay.width,overlay.height);
      o.globalCompositeOperation='destination-out';o.drawImage(mask,0,0);
      o.globalCompositeOperation='source-over';
      ctx.save();ctx.globalAlpha=Number($('mask-opacity').value)/100;
      ctx.drawImage(overlay,0,0);ctx.restore();
    }
    if(cursor){
      ctx.beginPath();ctx.arc(cursor.x,cursor.y,brush()/2,0,Math.PI*2);
      ctx.strokeStyle='#111';ctx.lineWidth=5;ctx.stroke();
      ctx.strokeStyle='white';ctx.lineWidth=3;ctx.stroke();
      ctx.strokeStyle=mode()==='restore'?'#087f51':'#d92142';ctx.lineWidth=1;ctx.stroke();
    }
    controls();
  }
  function zoom(){
    if(!mask)return;
    const fit=Math.min(1,(scroller.clientWidth-16)/canvas.width,460/canvas.height);
    canvas.style.width=Math.max(1,canvas.width*fit*Number($('mask-zoom').value)/100)+'px';
    $('mask-zoom-value').textContent=$('mask-zoom').value+'%';
  }
  function point(e){const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height};}
  function paint(a,b){
    const m=mask.getContext('2d');m.save();
    m.globalCompositeOperation=mode()==='restore'?'source-over':'destination-out';
    m.strokeStyle=m.fillStyle='#fff';m.lineWidth=brush();m.lineCap=m.lineJoin='round';
    m.beginPath();m.moveTo(a.x,a.y);m.lineTo(b.x,b.y);m.stroke();
    m.beginPath();m.arc(b.x,b.y,brush()/2,0,Math.PI*2);m.fill();m.restore();draw();
  }
  function remember(){undo.push(snapshot());if(undo.length>MAX_HISTORY)undo.shift();redo=[];}
  canvas.addEventListener('pointerdown',e=>{
    if(!mask||stroke||e.button!==0)return;e.preventDefault();
    canvas.setPointerCapture(e.pointerId);remember();cursor=point(e);stroke={id:e.pointerId,last:cursor};paint(cursor,cursor);
  });
  canvas.addEventListener('pointermove',e=>{
    if(!mask)return;cursor=point(e);
    if(stroke?.id===e.pointerId){paint(stroke.last,cursor);stroke.last=cursor;}else draw();
  });
  const finish=e=>{if(stroke?.id===e.pointerId){stroke=null;cursor=null;draw();}};
  for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,finish);
  canvas.addEventListener('pointerleave',()=>{if(!stroke){cursor=null;draw();}});
  function setMode(value){
    $('mask-restore').setAttribute('aria-pressed',String(value==='restore'));
    $('mask-erase').setAttribute('aria-pressed',String(value==='erase'));draw();
  }
  $('mask-restore').onclick=()=>{setMode('restore');$('mask-original').checked=true;draw();};
  $('mask-erase').onclick=()=>{setMode('erase');$('mask-original').checked=false;draw();};
  $('mask-brush').oninput=draw;$('mask-original').onchange=draw;$('mask-zoom').oninput=zoom;
  $('mask-view').onchange=draw;$('mask-opacity').oninput=draw;
  $('mask-undo').onclick=()=>{if(undo.length){redo.push(snapshot());restore(undo.pop());draw();}};
  $('mask-redo').onclick=()=>{if(redo.length){undo.push(snapshot());restore(redo.pop());draw();}};
  $('mask-reset').onclick=()=>{remember();mask.getContext('2d').clearRect(0,0,mask.width,mask.height);mask.getContext('2d').drawImage(initial,0,0);draw();};
  $('mask-cancel').onclick=()=>dialog.close();
  $('mask-apply').onclick=()=>{if(!mask||stroke)return;const out=clone(mask),apply=commit;dialog.close();apply(out);};
  dialog.addEventListener('close',clear);
  window.addEventListener('resize',()=>{if(dialog.open)zoom();});
  function open(photo,data,aiMask,cropLocal,edited,background,onApply){
    if(dialog.open)return;
    const x=Math.max(0,data.x),y=Math.max(0,data.y),w=Math.min(photo.naturalWidth-x,data.width),h=Math.min(photo.naturalHeight-y,data.height);
    if(w<1||h<1)return;
    const scale=MAX_EDGE/Math.max(w,h), mw=Math.max(1,Math.round(w*scale)), mh=Math.max(1,Math.round(h*scale));
    source=create(mw,mh);source.getContext('2d').drawImage(photo,x,y,w,h,0,0,mw,mh);
    initial=create(mw,mh);
    if(cropLocal)initial.getContext('2d').drawImage(aiMask,0,0,mw,mh);
    else{
      const sx=aiMask.width/photo.naturalWidth,sy=aiMask.height/photo.naturalHeight;
      initial.getContext('2d').drawImage(aiMask,x*sx,y*sy,w*sx,h*sy,0,0,mw,mh);
    }
    mask=clone(initial);overlay=create(mw,mh);
    if(edited){mask.getContext('2d').clearRect(0,0,mw,mh);mask.getContext('2d').drawImage(edited,0,0,mw,mh);}
    color=background;commit=onApply;undo=[];redo=[];canvas.width=mw;canvas.height=mh;
    $('mask-original').checked=true;$('mask-zoom').value=100;$('mask-brush').value=24;
    setMode('restore');dialog.showModal();zoom();draw();
  }
  return {open};
})();
