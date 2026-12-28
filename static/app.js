'use strict';

const $ = id => document.getElementById(id);
const file = $('file'), photo = $('photo'), dropzone = $('dropzone');
const width = $('width'), height = $('height'), dpi = $('dpi'), preset = $('preset');
const MAX_BYTES = 32 * 1024 * 1024;
let cropper = null, ready = false, loading = false, sourceBlob = null, sourceUrl = null;
let revision = 0, loadId = 0, pending = null, result = null, previewFrame = 0;
let activeCrop = null, previousSettings = null, previousDimensions = null, baseZoom = 1;
let limitInfo = null, retryUntil = 0, limitFetch = 0, limitTimer = 0, limitOffline = false;
let elapsedTimer = 0;
let selectedPreset = PRESETS[0], maskCache = null;
const backgrounds = {white:'#ffffff',offwhite:'#faf9f6',gray:'#edf0f2',blue:'#e4effb'};
const aiSelected = () => $('background').value !== 'original';
const browserAI=typeof PhotoLocalAI!=='undefined';
const needsLocalAI=()=>browserAI&&aiSelected()&&!maskCache;
const needsServer = () => !browserAI&&aiSelected()&&!maskCache;
let correctedMask=null, subjectPoint=[.5,.43], pickingSubject=false;
const correctionKey=data=>data?[data.x,data.y,data.width,data.height].join(':'):'';
const correctionFor=data=>correctedMask&&correctedMask.origin===maskCache&&correctedMask.key===correctionKey(data)?correctedMask.canvas:null;
function resetSubject(){subjectPoint=[.5,.43];pickingSubject=false;$('before').classList.remove('picking-subject');$('subject-hint').textContent='Default: centre of the crop. Select your subject if other people are visible.';}
function clearCorrection(){if(correctedMask)correctedMask.canvas.width=correctedMask.canvas.height=0;correctedMask=null;}
const processingDialog = $('processing-dialog');

function formatWait(seconds) {
  const minutes = Math.floor(seconds / 60), rest = seconds % 60;
  return minutes ? `${minutes}m ${rest}s` : `${rest}s`;
}
function updateUsage() {
  const info = limitInfo;
  const badge = $('server-state');
  const count = $('usage-count');
  const message = $('usage-message');
  const remainingSeconds = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000));
  if (!info || limitOffline) {
    count.textContent = '—';
    $('usage-window').textContent = limitOffline ? 'Cannot reach server' : 'Checking server availability';
    badge.className = 'server-state' + (limitOffline ? ' offline' : '');
    $('server-state-text').textContent = limitOffline ? 'Offline' : 'Checking';
    message.hidden = true;
    return;
  }
  count.textContent = `${info.remaining} of ${info.limit} remaining`;
  $('usage-meter').max = info.limit;
  $('usage-meter').value = info.limit - info.remaining;
  $('usage-window').textContent = `${formatWait(info.window_seconds)} rolling window`;
  badge.className = 'server-state ' + (info.available ? 'ready' : 'wait');
  $('server-state-text').textContent = info.available ? 'Ready' : info.reason === 'busy' ? 'Busy' : info.reason === 'quota' ? 'Limit reached' : 'Resting';
  message.hidden = info.available || !!pending;
  const reason = info.reason === 'quota' ? 'Next request available in' : info.reason === 'cooldown' ? 'Server break ends in' : 'Checking again in';
  message.textContent = `${reason} ${formatWait(remainingSeconds)}.`;
}
function scheduleLimits() {
  clearTimeout(limitTimer);
  if (document.hidden || !needsServer() || (limitInfo?.available && !limitOffline)) return;
  const wait = limitInfo && !limitInfo.available ? Math.max(1, Math.min(5, Math.ceil((retryUntil-Date.now())/1000))) : 20;
  limitTimer = setTimeout(refreshLimits, limitOffline ? 5000 : wait * 1000);
}
function acceptLimits(info) {
  limitInfo = info;
  limitOffline = false;
  retryUntil = Date.now() + info.retry_after * 1000;
  updateUsage();
  controls();
  scheduleLimits();
}
async function refreshLimits() {
  if (!needsServer()) return;
  const id = ++limitFetch;
  try {
    const response = await fetch('/api/limits', {cache: 'no-store'});
    if (!response.ok) throw new Error('Server unavailable');
    const info = await response.json();
    if (id !== limitFetch) return;
    acceptLimits(info);
  } catch {
    if (id !== limitFetch) return;
    limitOffline = true;
    updateUsage();
    controls();
    scheduleLimits();
  }
}
function openProcessing(serverJob,localJob=false) {
  $('processing-heading').textContent = serverJob ? 'Preparing your ID photo' : 'Preparing your file';
  $('processing-description').textContent = serverJob ? 'A reduced copy is being processed to detect the background. The first run may take a few minutes.' : 'Cropping and encoding your image on this device.';
  $('processing-stage').textContent = serverJob ? 'AI background detection' : 'Resizing and compressing';
  $('cancel-hint').textContent = serverJob ? 'The server may finish the current job after you stop waiting.' : 'Interrupts the local export. Your image stays in the browser.';
  if(localJob){
    $('processing-heading').textContent='Preparing your photo on this device';
    $('processing-description').textContent='The lightweight model runs locally. The first use downloads the AI files; no photograph is uploaded.';
    $('processing-stage').textContent='Loading local background detection';
  }
  clearInterval(elapsedTimer);
  const started = Date.now();
  $('elapsed-time').textContent = '0s elapsed';
  if (!processingDialog.open) processingDialog.showModal();
  elapsedTimer = setInterval(() => {
    $('elapsed-time').textContent = `${formatWait(Math.floor((Date.now()-started)/1000))} elapsed`;
  }, 1000);
}
function closeProcessing() {
  clearInterval(elapsedTimer);
  if (processingDialog.open) processingDialog.close();
}
function stopWaiting() {
  if (!pending) return;
  revision++;
  pending.abort();
  pending = null;
  activeCrop = null;
  closeProcessing();
  clearResult();
  status(needsServer() ? 'Stopped waiting. The server may still be processing this request. Your allowance may have been used.' : 'Export stopped.', 'busy');
  refreshLimits();
  controls();
}

function status(message = '', kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}
function uploadStatus(message = '', kind = '') {
  $('upload-status').textContent = message;
  $('upload-status').className = `status ${kind}`;
}
const {UNIT_MM,pixelDimensions,fmtNumber,parseSize,convertDimensions,coverRatio}=PhotoGeometry;
function applyFormSize() {
  const field=$('form-size'), note=$('form-size-status');
  const parsed=parseSize(field.value,Number(dpi.value));
  if(!parsed) {
    note.textContent='Not applied. Enter width × height with matching units, e.g. 3.5 × 4.5 cm. Output must be 16–2400 px per side (physical sizes 10–200 mm).';
    note.className='status error';field.setAttribute('aria-invalid','true');focusField('form-size');return;
  }
  field.removeAttribute('aria-invalid');
  $('unit').value=parsed.unit;width.value=parsed.w;height.value=parsed.h;
  updateDimensions();
  note.textContent='Size applied. The crop now follows the selected aspect ratio.';
  note.className='status success';
}
function dimensions() {
  const w=Number(width.value),h=Number(height.value),d=Number(dpi.value),unit=$('unit').value;
  const pixels=pixelDimensions(w,h,unit,d);
  if (!pixels) return null;
  const [pw,ph]=pixels;
  return {w,h,d,unit,pw,ph,ratio:pw/ph};
}
const validationFields=['unit','width','height','dpi','min-kb','max-kb','caption-name','caption-date'];
function validation() {
  return PhotoValidation.validate({
    width:width.value,height:height.value,unit:$('unit').value,dpi:dpi.value,
    minKB:$('min-kb').value,maxKB:$('max-kb').value,strip:!!selectedPreset.strip,
    name:$('caption-name').value,date:$('caption-date').value,
    badInput:validationFields.filter(id=>$(id).validity?.badInput)
  });
}
function settings() {
  const dims=dimensions(),checked=validation();
  if (!dims||checked.errors.length) return null;
  return {...dims,min:checked.min,max:checked.max,pad:$('pad-min').checked,background:$('background').value,
    name:$('caption-name').value.trim(),date:$('caption-date').value,jpgOnly:!!selectedPreset.jpg};
}
function focusField(id) {
  const field=$(id);
  if(!field||!field.getClientRects().length) return;
  field.focus({preventScroll:true});
  field.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
}
let lastValidationSignature=null;
function showValidation(errors=validation().errors) {
  const signature=JSON.stringify(errors);
  if(signature===lastValidationSignature)return;
  lastValidationSignature=signature;
  const byField=new Map(errors.map(issue=>[issue.field,issue]));
  for(const id of validationFields) {
    const field=$(id),issue=byField.get(id),errorId=id+'-field-error';
    let note=$(errorId);
    if(!note) {
      note=document.createElement('p');note.id=errorId;note.className='field-error';note.hidden=true;field.after(note);
    }
    note.hidden=!issue;note.textContent=issue?.message||'';
    const descriptions=(field.getAttribute('aria-describedby')||'').split(/\s+/).filter(v=>v&&v!==errorId);
    if(issue) {
      field.setAttribute('aria-invalid','true');descriptions.push(errorId);
    } else field.removeAttribute('aria-invalid');
    if(descriptions.length)field.setAttribute('aria-describedby',descriptions.join(' '));
    else field.removeAttribute('aria-describedby');
  }
  const summary=$('settings-error'),list=$('validation-list');
  summary.hidden=!errors.length;
  $('validation-count').textContent=errors.length===1?'1 setting needs attention':errors.length+' settings need attention';
  list.replaceChildren();
  for(const issue of errors) {
    const li=document.createElement('li'),button=document.createElement('button');
    button.type='button';button.className='validation-link';
    button.textContent=issue.label+': '+issue.message;
    button.addEventListener('click',()=>focusField(issue.field));
    li.append(button);list.append(li);
  }
}
function controls() {
  const server = needsServer();
  const invalid=!settings();
  $('generate').disabled = !ready || loading || !!pending || (!invalid && server && (!limitInfo?.available || limitOffline));
  $('generate-label').textContent = pending ? 'Processing…' : invalid ? 'Fix settings' : (server||needsLocalAI()) ? 'Remove background & export' : 'Prepare image';
  $('generate').classList.toggle('needs-fix',invalid);
  $('spinner').hidden = !pending;
  $('generate').setAttribute('aria-busy', String(!!pending));
  $('precision-options').hidden=!browserAI||!aiSelected();
  $('ai-mode').disabled=!!pending;
  $('pick-subject').disabled=!ready||!!pending||$('ai-mode').value!=='precision';
  $('reset-subject').disabled=$('pick-subject').disabled;
  $('correct-mask').hidden = !result || !aiSelected() || !maskCache || !!pending || loading;
  $('download-jpg').disabled = !result || !result.jpgOk || loading;
  $('download-png').disabled = !result?.png || loading;
  $('download-png').hidden = selectedPreset.jpg === true;
  $('usage-panel').hidden = !server;
  $('local-note').hidden = server;
  $('local-note').querySelector('span').textContent = aiSelected() && maskCache ? 'Background mask cached for this photo. Editing, resizing and compressing need no new AI job.' : 'Crop and compression run in this browser. No AI request or server quota required.';
  $('privacy-text').textContent = server ? 'Optional server AI' : 'On-device editing';
  if(browserAI){
    $('local-note').querySelector('span').textContent=maskCache&&aiSelected()?'Background mask cached. '+(maskCache.method||'No repeat AI job needed.'):aiSelected()?'AI runs on your device. Precision mode downloads two models; Fast mode uses the lightweight model.':'All cropping and compression runs on your device.';
    $('privacy-text').textContent='Photos stay on your device';
    $('model-hint').textContent='First AI use downloads model files. Performance and edge quality depend on your device.';
  }
  $('model-hint').hidden = !server&&!needsLocalAI();
  for (const id of ['zoom-in', 'zoom-out', 'zoom-slider', 'fit-photo', 'reset']) $(id).disabled = !ready || loading;
  $('dropzone').setAttribute('aria-busy', String(loading));
}
function configurePreset(id) {
  selectedPreset = PRESETS.find(p=>p.id===id) || PRESETS[0];
  const p=selectedPreset;
  $('form-size').value='';$('form-size-status').textContent='';$('form-size').removeAttribute('aria-invalid');
  $('unit').value=p.unit; width.value=p.w; height.value=p.h; dpi.value=p.dpi;
  $('min-kb').value=p.min??''; $('max-kb').value=p.max??'';
  $('pad-min').checked=false;
  $('background').value=p.ai?'white':'original';
  $('background-options').hidden=!p.ai;
  $('caption-fields').hidden=!p.strip;
  $('preset-note').textContent=p.note||'General size template. Confirm the actual application requirements.';
  $('preset-source').hidden=!p.source;
  if(p.source) $('preset-source').href=p.source; else $('preset-source').removeAttribute('href');
  $('format-note').textContent=p.jpg?'JPG (JPEG)':'JPG / PNG';
  $('guide-title').textContent=p.kind==='photo'?'Framing tips':'Document tips';
  $('guide-copy').textContent=p.kind==='photo'?'Keep your face centred and visible, with room above the head. Follow the selected notice.':'Use your own original ink or writing on clean white paper. Include the entire required mark or sheet and avoid blur or shadows.';
  $('editor-hint').textContent=ready?'Drag the crop box or use its corner handles.':p.kind==='photo'?'Upload a clear, front-facing portrait.':'Upload a clear image of your original document.';
  updateDimensions();
  clearTimeout(limitTimer);
  if(needsServer()) refreshLimits(); else limitFetch++;
}
function populatePresets() {
  const groups=new Map();
  for(const p of PRESETS) {
    if(!groups.has(p.group)){const group=document.createElement('optgroup');group.label=p.group;preset.append(group);groups.set(p.group,group);}
    const option=document.createElement('option');option.value=p.id;option.textContent=p.label;groups.get(p.group).append(option);
  }
}
function clearMask() {
  clearCorrection();
  if(maskCache) {if(maskCache.edgeDelta)maskCache.edgeDelta.width=maskCache.edgeDelta.height=0;maskCache.width=0;maskCache.height=0;}
  maskCache=null;
}
function clearResult() {
  if (result) {
    if(result.png) URL.revokeObjectURL(result.png);
    URL.revokeObjectURL(result.jpg);
  }
  result = null;
  $('after').hidden = true;
  $('after').removeAttribute('src');
  $('after-empty').hidden = false;
  $('after-empty').textContent = 'Result';
  $('inspect').hidden = true;
  if ($('inspect-dialog').open) $('inspect-dialog').close();
  $('inspect-photo').removeAttribute('src');
  $('result-meta').hidden = true;
  $('size-result').hidden = true;
  $('size-actions').hidden = true;
  if ($('size-dialog').open) $('size-dialog').close();
}
function invalidate(message = '') {
  const hadOutput = !!result || !!pending;
  revision++;
  if (pending) {
    pending.abort();
    pending = null;
    closeProcessing();
    refreshLimits();
  }
  activeCrop = null;
  clearResult();
  status(hadOutput && message ? message : '');
  controls();
}
function fitPreviews(s = dimensions()) {
  if (!s) return;
  for (const id of ['before-frame', 'after-frame']) {
    const frame = $(id);
    const well = frame.parentElement;
    const style = getComputedStyle(well);
    const availableH = well.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    frame.style.aspectRatio = `${s.pw} / ${s.ph}`;
    frame.style.width = `min(100%, ${Math.max(1, availableH * s.ratio)}px)`;
  }
}
function updateDimensions(adjustCrop = true) {
  const unit=$('unit').value;
  for(const field of [width,height]) {field.min=unit==='px'?16:fmtNumber(10/UNIT_MM[unit]);field.max=unit==='px'?2400:fmtNumber(200/UNIT_MM[unit]);field.step=unit==='px'?1:'any';}
  $('width-label').textContent=`Width (${unit})`; $('height-label').textContent=`Height (${unit})`;
  const dims=dimensions(),s=settings();
  $('print-size').textContent=dims?(dims.pw/dims.d*2.54).toFixed(2)+' × '+(dims.ph/dims.d*2.54).toFixed(2)+' cm':'—';
  $('pixel-size').textContent=dims?dims.pw+' × '+dims.ph+' px':'Check dimensions';
  showValidation();
  if(adjustCrop && (!s||!previousSettings||JSON.stringify(s)!==JSON.stringify(previousSettings)))
    invalidate('Settings changed. Prepare the image again.');
  if(dims) {
    fitPreviews(dims);
    if(adjustCrop&&cropper&&ready&&(!previousDimensions||Math.abs(dims.ratio-previousDimensions.ratio)>1e-8)) cropper.setAspectRatio(dims.ratio);
  } else $('quality-note').hidden=true;
  previousDimensions=dims;
  previousSettings=s;
  schedulePreview();controls();
}
function currentGeometry() {
  if (!ready || !cropper) return null;
  const {x, y, width, height} = cropper.getData();
  return {x, y, width, height};
}
function cropChanged() {
  if (!ready || !cropper) return;
  const current = currentGeometry();
  if(maskCache?.cropKey&&maskCache.cropKey!==correctionKey(current)){
    if(maskCache.cropKey.split(':').some((v,i)=>Math.abs(Number(v)-[current.x,current.y,current.width,current.height][i])>.5)){
      clearMask();resetSubject();
    }
  }
  if(correctedMask&&correctedMask.key!==correctionKey(current))clearCorrection();
  // Compare against the actual crop sent to the API, not incidental rendering events.
  if (activeCrop && Object.keys(activeCrop).some(key => Math.abs(activeCrop[key] - current[key]) > 0.5)) {
    invalidate('Crop changed. Generate the photo again.');
  }
  schedulePreview();
}
function schedulePreview() {
  cancelAnimationFrame(previewFrame);
  previewFrame = requestAnimationFrame(() => {
    if (!ready || !cropper) return;
    const s = dimensions();
    if (!s) return;
    const scale = Math.min(1, 480 / Math.max(s.pw, s.ph));
    const canvas = cropper.getCroppedCanvas({
      width: Math.max(1, Math.round(s.pw * scale)),
      height: Math.max(1, Math.round(s.ph * scale)),
      fillColor: '#fff',
      imageSmoothingQuality: 'high'
    });
    if (!canvas) return;
    $('before').src = canvas.toDataURL('image/jpeg', .9);
    $('before').hidden = false;
    $('before-empty').hidden = true;
    const data = cropper.getData();
    const canvasData = cropper.getCanvasData();
    const zoom = canvasData.width / canvasData.naturalWidth / baseZoom;
    $('zoom-value').textContent = Number.isFinite(zoom) ? `${Math.round(zoom * 100)}%` : 'Zoom';
    const box=cropper.getCropBoxData();
    const slider=$('zoom-slider');
    const minZoom=Math.max(1,Math.floor(100*coverRatio(box,canvasData)/baseZoom));
    const current=Math.max(minZoom,Math.round(zoom*100));
    slider.min=minZoom;slider.max=Math.max(400,Math.ceil(current/100)*100);slider.value=current;
    slider.setAttribute('aria-valuetext',current+'% relative to initial view');
    const low = data.width + .5 < s.pw || data.height + .5 < s.ph;
    $('quality-note').hidden = !low;
    $('quality-note').textContent = low ? 'Your crop has about '+Math.round(data.width)+' × '+Math.round(data.height)+' source pixels; output is '+s.pw+' × '+s.ph+' px. Zoom out, enlarge the crop or use a higher-resolution photo for more detail.' : '';
  });
}
function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare photo.')), type, quality));
}
async function normalize(input) {
  const url = URL.createObjectURL(input);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 4096 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let blob = await canvasBlob(canvas, 'image/png');
    if (blob.size > MAX_BYTES) blob = await canvasBlob(canvas, 'image/jpeg', .98);
    if (blob.size > MAX_BYTES) throw new Error('Prepared photo exceeds 32 MB. Choose a smaller image.');
    return {blob, w: canvas.width, h: canvas.height};
  } finally {
    URL.revokeObjectURL(url);
  }
}
function removePhoto() {
  loadId++;
  loading = false;
  ready = false;
  invalidate();
  if (cropper) cropper.destroy();
  cropper = null;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceBlob = sourceUrl = null;
  clearMask();resetSubject();
  photo.removeAttribute('src');
  $('before').removeAttribute('src');
  $('before').hidden = true;
  $('before-empty').hidden = false;
  $('editor-area').hidden = true;
  $('replace').hidden = true;
  dropzone.hidden = false;
  $('quality-note').hidden = true;
  $('editor-hint').textContent = selectedPreset.kind==='photo'?'Upload a clear, front-facing portrait.':'Upload a clear image of your original document.';
  uploadStatus();
  controls();
  dropzone.focus();
}
async function load(input) {
  if (!input) return;
  if (typeof Cropper === 'undefined') {
    uploadStatus('Cropper.js is not installed. Run npm ci and reload.', 'error');
    return;
  }
  const accepted = ['image/jpeg', 'image/png', 'image/webp'].includes(input.type) ||
    (!input.type && /\.(jpe?g|png|webp)$/i.test(input.name));
  if (!accepted) {
    uploadStatus('Choose a JPG, PNG or WebP image.', 'error');
    return;
  }
  if (!input.size || input.size > MAX_BYTES) {
    uploadStatus('Choose a non-empty photo up to 32 MB.', 'error');
    return;
  }
  const id = ++loadId;
  loading = true;
  if (pending) invalidate('The photo is being replaced.');
  controls();
  uploadStatus('Preparing photo…', 'busy');
  try {
    const prepared = await normalize(input);
    if (id !== loadId) return;
    ready = false;
    invalidate();
    if (cropper) cropper.destroy();
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    clearMask();resetSubject();
    sourceBlob = prepared.blob;
    sourceUrl = URL.createObjectURL(sourceBlob);
    $('before').hidden = true;
    $('before-empty').hidden = false;
    photo.src = sourceUrl;
    dropzone.hidden = true;
    $('editor-area').hidden = false;
    $('replace').hidden = false;
    $('editor-hint').textContent = 'Drag the crop box or use its corner handles.';
    $('image-info').textContent = `${input.name} · ${prepared.w} × ${prepared.h} px`;
    const s = dimensions() || {ratio: 35/45};
    cropper = new Cropper(photo, {
      aspectRatio: s.ratio, viewMode: 1, dragMode: 'move', autoCropArea: .85,
      movable: true, zoomable: true, zoomOnWheel: true, zoomOnTouch: true,
      cropBoxMovable: true, cropBoxResizable: true, guides: true, center: true,
      background: false, rotatable: false, scalable: false, checkOrientation: false,
      toggleDragModeOnDblclick: false,
      ready() {
        if (id !== loadId) return;
        ready = true;
        loading = false;
        const initial = cropper.getCanvasData();
        baseZoom = initial.width / initial.naturalWidth || 1;
        const latest = dimensions();
        if (latest && latest.ratio !== s.ratio) cropper.setAspectRatio(latest.ratio);
        updateDimensions(false);
        uploadStatus();
        controls();
        if(needsServer()) refreshLimits();
      },
      crop: cropChanged
    });
  } catch (err) {
    if (id !== loadId) return;
    loading = false;
    uploadStatus('Could not open this photo. Try another JPG, PNG or WebP.', 'error');
    controls();
  }
}
function blobFromBase64(encoded, type) {
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  return new Blob([bytes], {type});
}
async function requestMask(controller, token) {
  const input=document.createElement('canvas');
  const fullW=photo.naturalWidth,fullH=photo.naturalHeight;
  const scale=Math.min(1,1600/Math.max(fullW,fullH));
  input.width=Math.max(1,Math.round(fullW*scale)); input.height=Math.max(1,Math.round(fullH*scale));
  const ctx=input.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,input.width,input.height);ctx.drawImage(photo,0,0,input.width,input.height);
  const blob=await canvasBlob(input,'image/jpeg',.9);
  if(token!==revision) throw new DOMException('Aborted','AbortError');
  const form=new FormData();
  form.append('photo',blob,'mask-input.jpg');
  for(const [key,value] of Object.entries({mode:'mask',x:0,y:0,crop_width:input.width,crop_height:input.height,width_mm:35,height_mm:45,dpi:300})) form.append(key,String(value));
  const response=await fetch('/api/process',{method:'POST',headers:{'X-Photo-Request':'1'},body:form,signal:controller.signal,cache:'no-store'});
  let body;
  try{body=await response.json();}catch{throw new Error('Unexpected server response. Try again.');}
  if(token!==revision) throw new DOMException('Aborted','AbortError');
  if(body.limits){limitFetch++;acceptLimits(body.limits);}
  if(!response.ok) throw new Error(typeof body.detail==='string'?body.detail:'AI processing failed.');
  const bitmap=await createImageBitmap(blobFromBase64(body.mask,'image/png'));
  try {
    if(token!==revision) throw new DOMException('Aborted','AbortError');
    if(bitmap.width!==input.width||bitmap.height!==input.height) throw new Error('Invalid mask dimensions.');
    const mask=document.createElement('canvas');mask.width=bitmap.width;mask.height=bitmap.height;
    const m=mask.getContext('2d',{willReadFrequently:true});m.drawImage(bitmap,0,0);
    const pixels=m.getImageData(0,0,mask.width,mask.height);
    for(let i=0;i<pixels.data.length;i+=4){pixels.data[i+3]=pixels.data[i];pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=255;}
    m.putImageData(pixels,0,0);maskCache=mask;
  }finally{bitmap.close();}
}
function renderCrop(s,data) {
  const canvas=document.createElement('canvas');canvas.width=s.pw;canvas.height=s.ph;
  const ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';
  const x=Math.max(0,data.x), y=Math.max(0,data.y);
  const w=Math.min(photo.naturalWidth-x,data.width),h=Math.min(photo.naturalHeight-y,data.height);
  ctx.drawImage(photo,x,y,w,h,0,0,s.pw,s.ph);
  if(s.background!=='original' && correctionFor(data)) {
    ctx.globalCompositeOperation='destination-in';
    ctx.drawImage(correctionFor(data),0,0,s.pw,s.ph);
    ctx.globalCompositeOperation='destination-over';
    ctx.fillStyle=backgrounds[s.background];ctx.fillRect(0,0,s.pw,s.ph);
    ctx.globalCompositeOperation='source-over';
  } else if(s.background!=='original') {
    if(!maskCache) throw new Error('No background mask available.');
    const sx=maskCache.width/photo.naturalWidth,sy=maskCache.height/photo.naturalHeight;
    if(maskCache.edgeDelta){
      // Transfer ONLY the estimated edge correction to original-resolution source RGB.
      // Fully opaque source detail and manually restored pixels remain unmodified.
      const d=document.createElement('canvas');d.width=s.pw;d.height=s.ph;
      const dc=d.getContext('2d',{willReadFrequently:true});dc.drawImage(maskCache.edgeDelta,0,0,s.pw,s.ph);
      const band=128;
      for(let row=0;row<s.ph;row+=band){
        const bh=Math.min(band,s.ph-row),a=ctx.getImageData(0,row,s.pw,bh),b=dc.getImageData(0,row,s.pw,bh);
        for(let i=0;i<a.data.length;i+=4){const weight=b.data[i+3]/255;if(weight)for(let c=0;c<3;c++)a.data[i+c]+=(b.data[i+c]-128)*weight;}
        ctx.putImageData(a,0,row);
      }d.width=d.height=0;
    }
    ctx.globalCompositeOperation='destination-in';
    if(maskCache.cropKey)ctx.drawImage(maskCache,0,0,s.pw,s.ph);
    else ctx.drawImage(maskCache,x*sx,y*sy,w*sx,h*sy,0,0,s.pw,s.ph);
    ctx.globalCompositeOperation='destination-over';
    ctx.fillStyle=backgrounds[s.background];ctx.fillRect(0,0,s.pw,s.ph);
    ctx.globalCompositeOperation='source-over';
  }
  if(selectedPreset.strip) {
    const stripH=Math.round(s.ph*.19), top=s.ph-stripH;
    ctx.fillStyle='#fff';ctx.fillRect(0,top,s.pw,stripH);
    ctx.fillStyle='#000';ctx.textAlign='center';ctx.textBaseline='middle';
    const [year,month,day]=s.date.split('-');
    const lines=[s.name,`${day}-${month}-${year}`];
    for(let i=0;i<lines.length;i++){
      let font=Math.floor(stripH*.30);ctx.font=`bold ${font}px sans-serif`;
      while(ctx.measureText(lines[i]).width>s.pw*.92&&font>7){font--;ctx.font=`bold ${font}px sans-serif`;}
      ctx.fillText(lines[i],s.pw/2,top+stripH*(i===0?.30:.73),s.pw*.92);
    }
  }
  return canvas;
}
async function generate() {
  const issues=validation().errors;
  if(issues.length) {showValidation(issues);focusField(issues[0].field);return;}
  if(maskCache?.cropKey&&maskCache.cropKey!==correctionKey(currentGeometry()))clearMask();
  const s=settings(),serverJob=needsServer(),localJob=needsLocalAI();
  if(!ready||loading||!s||!sourceBlob||pending||(serverJob&&(!limitInfo?.available||limitOffline))) return;
  const data=currentGeometry();
  if(!data||data.width<2||data.height<2){status('Select a larger crop.','error');return;}
  clearResult();
  const controller=new AbortController(),token=++revision;
  pending=controller;activeCrop=data;
  openProcessing(serverJob,localJob);controls();
  $('after-empty').textContent='Processing…';
  status(serverJob||localJob?'Detecting the background once.':'Preparing the image on this device.','busy');
  try {
    if(serverJob) await requestMask(controller,token);
    if(localJob){
      const mask=await PhotoLocalAI.mask(photo,controller.signal,stage=>{if(token===revision)$('processing-stage').textContent=stage;},data,$('ai-mode').value,subjectPoint);
      if(token!==revision){mask.width=mask.height=0;return;}
      maskCache=mask;
    }
    if(token!==revision)return;
    $('processing-stage').textContent='Resizing and compressing';
    const canvas=renderCrop(s,data);
    const jpeg=await PhotoExport.jpg(canvas,s.d,s.min,s.max,s.pad,controller.signal);
    if(token!==revision)return;
    const png=s.jpgOnly?null:await PhotoExport.png(canvas,s.d);
    if(token!==revision)return;
    result={png:png?URL.createObjectURL(png):null,jpg:URL.createObjectURL(jpeg.blob),jpgOk:jpeg.ok,w:s.pw,h:s.ph,dpi:s.d,
            min:s.min,max:s.max,jpgSize:jpeg.blob.size,pngSize:png?.size, padded:jpeg.padded, filename:selectedPreset.filename||selectedPreset.id.replace(/[^a-z0-9-]/gi,'-')};
    $('after').src=result.png||result.jpg;$('after').hidden=false;$('after-empty').hidden=true;$('inspect').hidden=false;
    $('result-meta').textContent=`${s.pw} × ${s.ph} px · ${s.d} DPI · JPG ${(result.jpgSize/1000).toFixed(1)} KB`+(png?` · PNG ${(png.size/1000).toFixed(1)} KB`:'');
    $('result-meta').hidden=false;
    const note=$('size-result');note.hidden=false;note.className='status '+(jpeg.ok?'success':'error');
    const range=describeRange(s.min,s.max), actual=describeKB(jpeg.blob.size);
    note.textContent=jpeg.ok?(jpeg.padded?'JPG: '+actual+' · '+range+'. Meets byte limits with optional comment padding; the portal may strip it.':'JPG: '+actual+' · '+range+'. Meets the selected file-size settings.'):
      'JPG: '+actual+' · Required: '+range+'. '+(jpeg.blob.size<s.min?'The best JPEG found within your maximum is below the minimum. Change the limit only if your form permits it, or try padding if allowed.':'The image exceeds the maximum after compression. Consider smaller permitted dimensions or a larger permitted cap.');
    $('size-actions').hidden=jpeg.ok;
    $('pad-retry').hidden=jpeg.ok||jpeg.blob.size>=s.min||s.pad;
    status(jpeg.ok?'Your image is ready. Review it before downloading.':'Image prepared. Choose a file-size fix or download with a warning.',jpeg.ok?'success':'busy');
    if(matchMedia('(max-width: 820px)').matches) $('results').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  }catch(err){
    if(token===revision&&err.name!=='AbortError'){$('after-empty').textContent='Result';status(err.message||'Could not prepare image.','error');}
  }finally{
    if(pending===controller){pending=null;closeProcessing();controls();if(serverJob){limitFetch++;clearTimeout(limitTimer);if(needsServer())refreshLimits();}}
  }
}
function describeKB(bytes) {return (bytes/1000).toFixed(3).replace(/\.?0+$/,'')+' KB';}
function describeRange(min,max) {
  return max===Infinity?(min?'at least '+describeKB(min):'no size limits'):
    min?describeKB(min)+' – '+describeKB(max):'at most '+describeKB(max);
}
function zoomToPercent(percent) {
  if (!ready||loading||!cropper) return;
  const box=cropper.getCropBoxData();
  cropper.zoomTo(percent/100*baseZoom,{x:box.left+box.width/2,y:box.top+box.height/2});
  schedulePreview();
}
function fitPhoto() {
  if (!ready||loading||!cropper) return;
  const box=cropper.getCropBoxData(), canvas=cropper.getCanvasData();
  // Minimum scale to cover the existing crop (no letterboxing); centre the source.
  const ratio=coverRatio(box,canvas);
  cropper.zoomTo(ratio,{x:box.left+box.width/2,y:box.top+box.height/2});
  const next=cropper.getCanvasData();
  cropper.setCanvasData({left:box.left+(box.width-next.width)/2,top:box.top+(box.height-next.height)/2});
  schedulePreview();
}
function download(format, allowOutside=false) {
  if (!result || (format==='jpg'&&!result.jpgOk&&!allowOutside) || !result[format] || loading || pending) return;
  const a = document.createElement('a');
  a.href = result[format];
  a.download = selectedPreset.filename ? `${result.filename}.${format}` : `${result.filename}-${result.w}x${result.h}-${result.dpi}dpi.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
dropzone.addEventListener('click', () => file.click());
$('replace').addEventListener('click', () => file.click());
$('remove-photo').addEventListener('click', removePhoto);
file.addEventListener('change', () => {
  load(file.files[0]);
  file.value = '';
});
const editor = document.querySelector('.editor');
for (const event of ['dragenter', 'dragover']) editor.addEventListener(event, e => {
  if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
  e.preventDefault();
  dropzone.classList.add('dragover');
});
editor.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
editor.addEventListener('drop', e => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  dropzone.classList.remove('dragover');
  load(e.dataTransfer.files[0]);
});
populatePresets();
preset.addEventListener('change',()=>{invalidate();configurePreset(preset.value);});
$('apply-size').addEventListener('click',applyFormSize);
$('form-size').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();applyFormSize();}});
$('form-size').addEventListener('input',()=>{$('form-size-status').textContent='';$('form-size').removeAttribute('aria-invalid');});
$('unit').addEventListener('change',()=>{
  const prior=previousDimensions,unit=$('unit').value;
  if(prior){
    const converted=convertDimensions(prior,unit);
    width.value=converted[0];height.value=converted[1];
  }
  updateDimensions();
});
for(const field of [width,height,$('min-kb'),$('max-kb'),$('caption-name'),$('caption-date')]) field.addEventListener('input',()=>updateDimensions());
$('pad-min').addEventListener('change',()=>updateDimensions());
$('background').addEventListener('change',()=>{updateDimensions();clearTimeout(limitTimer);if(needsServer())refreshLimits();else limitFetch++;});
dpi.addEventListener('change',()=>updateDimensions());
$('zoom-in').addEventListener('click', () => zoomToPercent(Number($('zoom-slider').value)*1.1));
$('zoom-out').addEventListener('click', () => zoomToPercent(Number($('zoom-slider').value)/1.1));
$('zoom-slider').addEventListener('input',()=>zoomToPercent(Number($('zoom-slider').value)));
$('fit-photo').addEventListener('click',fitPhoto);
$('reset').addEventListener('click', () => {
  cropper?.reset();
  const s = dimensions();
  if (s) cropper?.setAspectRatio(s.ratio);
});
$('crop-stage').addEventListener('keydown', e => {
  if (!ready || loading || !cropper) return;
  const step = e.shiftKey ? 12 : 2;
  const moves = {ArrowLeft: [-step,0], ArrowRight: [step,0], ArrowUp: [0,-step], ArrowDown: [0,step]};
  if (moves[e.key]) {
    e.preventDefault();
    const box = cropper.getCropBoxData();
    cropper.setCropBoxData({left: box.left + moves[e.key][0], top: box.top + moves[e.key][1]});
  } else if (['+', '=', '-'].includes(e.key)) {
    e.preventDefault();
    cropper.zoom(e.key === '-' ? -.1 : .1);
  }
});
$('correct-mask').addEventListener('click',()=>{
  const data=currentGeometry(), base=maskCache, key=correctionKey(data);
  if(!result||!data||!base||pending||!aiSelected())return;
  PhotoMaskEditor.open(photo,data,base,typeof base.cropKey==='string',correctionFor(data),backgrounds[$('background').value],mask=>{
    if(maskCache!==base||correctionKey(currentGeometry())!==key){mask.width=mask.height=0;return;}
    clearCorrection();correctedMask={origin:base,key,canvas:mask};
    generate();
  });
});
$('ai-mode').addEventListener('change',()=>{clearMask();resetSubject();invalidate('AI mode changed. Prepare again.');controls();});
$('pick-subject').addEventListener('click',()=>{
  pickingSubject=true;$('subject-hint').textContent='Tap or click the main person’s upper body in the Before preview below.';
  $('before').classList.add('picking-subject');
  $('before').scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
  $('before').focus({preventScroll:true});
});
$('before').addEventListener('click',e=>{
  if(!pickingSubject||!ready||pending||$('ai-mode').value!=='precision'||!aiSelected())return;
  const r=e.currentTarget.getBoundingClientRect();
  subjectPoint=[Math.max(.01,Math.min(.99,(e.clientX-r.left)/r.width)),Math.max(.01,Math.min(.99,(e.clientY-r.top)/r.height))];
  pickingSubject=false;$('before').classList.remove('picking-subject');clearMask();
  $('subject-hint').textContent='Subject selected. Prepare the image to detect that person.';
  invalidate('Subject changed. Prepare again.');controls();
});
$('before').addEventListener('keydown',e=>{if(e.key==='Escape'&&pickingSubject){resetSubject();clearMask();invalidate('Subject reset. Prepare again.');}});
$('reset-subject').addEventListener('click',()=>{resetSubject();clearMask();invalidate('Subject reset. Prepare again.');});
$('generate').addEventListener('click', generate);
$('stop-waiting').addEventListener('click', stopWaiting);
processingDialog.addEventListener('cancel', e => { e.preventDefault(); stopWaiting(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(limitTimer);
  else refreshLimits();
});
setInterval(() => { if (!document.hidden) updateUsage(); }, 1000);
$('edit-size-limits').addEventListener('click',()=>{
  const field=result&&result.jpgSize<result.min?$('min-kb'):$('max-kb');
  focusField(field.id);
});
$('pad-retry').addEventListener('click',()=>{
  if(!result||result.jpgOk||result.jpgSize>=result.min) return;
  $('pad-min').checked=true;updateDimensions();generate();
});
$('download-anyway').addEventListener('click',()=>{
  if(!result||result.jpgOk||loading||pending) return;
  $('size-dialog-detail').textContent='Actual JPG: '+describeKB(result.jpgSize)+'. Required: '+describeRange(result.min,result.max)+'.';
  $('size-dialog').showModal();
});
$('cancel-size-download').addEventListener('click',()=>$('size-dialog').close());
$('confirm-size-download').addEventListener('click',()=>{$('size-dialog').close();download('jpg',true);});
$('download-jpg').addEventListener('click', () => download('jpg'));
$('download-png').addEventListener('click', () => download('png'));
$('inspect').addEventListener('click', () => {
  if (!result) return;
  $('inspect-photo').src = result.png || result.jpg;
  $('inspect-dialog').showModal();
});
$('close-inspect').addEventListener('click', () => $('inspect-dialog').close());
window.addEventListener('resize', () => fitPreviews());
configurePreset(preset.value);
if (typeof Cropper === 'undefined') uploadStatus('Cropper.js missing. Run npm ci, then reload this page.', 'error');
