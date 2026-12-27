'use strict';
// One set of validation rules drives messages, navigation and the export guard.
const PhotoValidation = (() => {
  const geometry = typeof module!=='undefined' && module.exports
    ? require('./geometry.js') : PhotoGeometry;
  const {UNIT_MM,pixelDimensions}=geometry;
  function validate(values) {
    const errors=[];
    const add=(field,label,message)=>errors.push({field,label,message});
    const {unit,strip}=values;
    const d=Number(values.dpi);
    const unitOK=unit==='px'||Object.hasOwn(UNIT_MM,unit);
    const dpiOK=Number.isFinite(d)&&d>=72&&d<=600;
    if(!unitOK) add('unit','Measurement unit','Select mm, cm, inches or pixels.');
    for(const field of ['width','height']){
      const label=field==='width'?'Width':'Height';
      const raw=values[field], n=Number(raw);
      if(values.badInput?.includes(field)||raw===''||!Number.isFinite(n)) {
        add(field,label,'Enter a valid '+label.toLowerCase()+'.');continue;
      }
      if(!unitOK) continue;
      if(unit==='px'){
        if(!Number.isInteger(n)||n<16||n>2400) {
          add(field,label,'Enter a whole number from 16 to 2400 px.');continue;
        }
      }else{
        const factor=UNIT_MM[unit],physical=n*factor;
        if(physical<10-1e-7||physical>200+1e-7){
          const range=unit==='cm'?'1–20 cm':unit==='in'?'approximately 0.394–7.874 inches':'10–200 mm';
          add(field,label,'Enter '+range+' (physical size 10–200 mm).');continue;
        }
      }
      if(dpiOK){
        const px=unit==='px'?n:Math.round(n*UNIT_MM[unit]/25.4*d);
        if(px<16||px>2400){
          add(field,label,'This produces '+px+' px at '+d+' DPI. Change '+label.toLowerCase()+' or resolution to obtain 16–2400 px.');continue;
        }
        if(strip&&px<100) add(field,label,'A name/date photo needs at least 100 output pixels in '+label.toLowerCase()+'.');
      }
    }
    if(!dpiOK) add('dpi','Resolution','Select a resolution from 72 to 600 DPI.');
    const min=values.minKB===''?0:Number(values.minKB);
    const max=values.maxKB===''?Infinity:Number(values.maxKB);
    const minOK=!values.badInput?.includes('min-kb')&&Number.isFinite(min)&&min>=0&&min<=5000;
    const maxOK=!values.badInput?.includes('max-kb')&&(values.maxKB===''||(Number.isFinite(max)&&max>=1&&max<=5000));
    if(!minOK) add('min-kb','Minimum JPG size','Enter 0–5000 KB, or leave empty for no minimum.');
    if(!maxOK) add('max-kb','Maximum JPG size','Enter 1–5000 KB, or leave empty for no maximum.');
    if(minOK&&maxOK&&min>max)
      add('max-kb','Maximum JPG size','Maximum ('+max+' KB) must be at least the minimum ('+min+' KB). Increase maximum or lower minimum.');
    if(strip){
      if(!values.name.trim()) add('caption-name','Name','Enter the name to print on the photograph.');
      if(!values.date||values.badInput?.includes('caption-date')) add('caption-date','Photo date','Choose the actual date of the photograph.');
    }
    // Keep the same rounding and bounds as the crop and export code.
    const pixels=pixelDimensions(Number(values.width),Number(values.height),unit,d);
    return {errors,pixels,min:min*1000,max:max*1000};
  }
  return {validate};
})();
if(typeof module!=='undefined'&&module.exports) module.exports=PhotoValidation;
