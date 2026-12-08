import {depthBounds, dimensions} from './geometry.mjs';
import {predictDepth, contourBounds} from './engines.mjs';

const $ = id => document.getElementById(id);
const controls = [...$('methods').querySelectorAll('button')];
const video = $('video');
const photo = $('preview');
const overlay = $('xr-overlay');
const digits = new Intl.NumberFormat('ar-IQ', {maximumFractionDigits:0});
const methods = {
  xr: {
    name:'WebXR',
    description:'يقرأ العمق من جهازك أثناء تحريك الموبايل. يحتاج متصفح وموبايل يدعمان WebXR Depth.',
    url:'https://github.com/immersive-web/webxr-samples',
  },
  ai: {
    name:'Depth Anything V2',
    description:'يقدّر العمق من صورة الكاميرا ويحدد سطح الصندوق تلقائيًا. القياس يعتمد على زاوية عدسة تقديرية.',
    url:'https://github.com/DepthAnything/Depth-Anything-V2',
  },
  cv: {
    name:'OpenCV.js',
    description:'يكتشف الحواف الأربع من صورة الكاميرا، ويستخدم Depth Anything V2 لتقدير المسافة. القياس يعتمد على زاوية عدسة تقديرية.',
    url:'https://github.com/opencv/opencv',
  },
};

let method = 'xr';
let stream;
let xr;
let operation = 0;
let analyzing = false;
const readings = new Map();
const say = message => { $('status').textContent = message; };

function show(target) {
  video.hidden = target !== 'video';
  photo.hidden = target !== 'photo';
  $('placeholder').hidden = target !== 'placeholder';
  $('capture').hidden = target !== 'video';
  $('close').hidden = target !== 'video';
}

function closeCamera() {
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
}

function activate(next) {
  if (next === method && $('name').textContent === methods[method].name && $('source').href) return;
  operation++;
  closeCamera();
  xr?.end().catch(() => {});
  method = next;
  controls.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.method === method)));
  $('name').textContent = methods[method].name;
  $('description').textContent = methods[method].description;
  $('source').href = methods[method].url;
  $('open').disabled = false;
  $('native-button').hidden = true;
  say('');
  show('placeholder');
}

function save(which, result) {
  readings.set(which,result);
  $('readings').replaceChildren(...Object.keys(methods).filter(key => readings.has(key)).map(key => {
    const row = document.createElement('tr');
    const entry = readings.get(key);
    for(const label of [methods[key].name, digits.format(entry.width)+' سم',digits.format(entry.height)+' سم']) {
      const cell = row.insertCell();
      cell.textContent = label;
    }
    return row;
  }));
  $('results').hidden = false;
  say('تم القياس. تگدر تجرب بقية الطرق على نفس الصندوق.');
}

async function openCamera() {
  if (method === 'xr') {
    await openXR();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    $('native').click();
    return;
  }
  const request = ++operation;
  $('open').disabled = true;
  $('native-button').hidden = true;
  say('جاري فتح الكاميرا…');
  try {
    const camera = await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}, audio:false,
    });
    if (request !== operation) {
      camera.getTracks().forEach(track => track.stop());
      return;
    }
    stream = camera;
    video.srcObject=stream;
    $('capture').disabled = true;
    show('video');
    await video.play();
    if (request === operation) {
      $('capture').disabled = false;
      say('خلّي واجهة الصندوق بالنص واضغط «قِس الصندوق».');
    }
  } catch {
    if (request !== operation) return;
    closeCamera();
    show('placeholder');
    $('open').disabled = false;
    $('native-button').hidden = false;
    say('المعاينة ما اشتغلت. فعّل إذن الكاميرا أو اضغط «التقاط بكاميرا الهاتف».');
  }
}

function frameToPhoto(image,width,height) {
  const scale = Math.min(1, 900/Math.max(width,height));
  photo.width = Math.max(1, Math.round(width*scale));
  photo.height = Math.max(1, Math.round(height*scale));
  photo.getContext('2d').drawImage(image,0,0,photo.width,photo.height);
  return photo;
}

async function analyze() {
  if (analyzing) {
    say('التحليل السابق بعده شغّال. جرّب بعد ما يخلص.');
    return;
  }
  const request = ++operation;
  const which = method;
  analyzing = true;
  $('open').disabled = true;
  $('native-button').hidden = true;
  const update = message => { if (request === operation) say(message); };
  try {
    const frame = document.createElement('canvas');
    frame.width=photo.width;
    frame.height=photo.height;
    frame.getContext('2d').drawImage(photo,0,0);
    const edges = which === 'cv' ? contourBounds(frame) : Promise.resolve(null);
    const [map, outline] = await Promise.all([predictDepth(frame,update), edges]);
    if (request !== operation) return;
    const bounds = which === 'cv' ? outline : depthBounds(map);
    // Convert the assumed 72-degree diagonal view into normalized focal lengths.
    const focal = Math.hypot(frame.width,frame.height)/(2*Math.tan(Math.PI/5));
    const result = dimensions(map,bounds,focal/frame.width,focal/frame.height);
    if (!result) {
      say('حدود الصندوق ما وضحت. خلّيه يتوسط الصورة، بخلفية أبعد ولون يختلف عن الصندوق.');
      return;
    }
    const {left,right,top,bottom} = result.bounds;
    const context = photo.getContext('2d');
    context.strokeStyle='#abf463';
    context.lineWidth=4;
    context.strokeRect(left*photo.width,top*photo.height,(right-left)*photo.width,(bottom-top)*photo.height);
    save(which,result);
  } catch(error) {
    console.error(error);
    update('محرك التحليل ما اشتغل. افحص اتصالك وجرّب من Chrome، أو جرّب تبويبة ثانية.');
  } finally {
    analyzing = false;
    if (request === operation) $('open').disabled=false;
  }
}

async function openXR() {
  const request = ++operation;
  $('open').disabled = true;
  let session;
  try {
    if (!navigator.xr?.requestSession) throw new Error('WebXR unavailable');
    session = await navigator.xr.requestSession('immersive-ar',{
      requiredFeatures:['depth-sensing','dom-overlay'],
      domOverlay:{root:overlay},
      depthSensing:{usagePreference:['cpu-optimized'],dataFormatPreference:['luminance-alpha','float32']},
    });
    if (request !== operation) { await session.end(); return; }
    xr = session;
    const gl = document.createElement('canvas').getContext('webgl',{xrCompatible:true,alpha:true});
    if (!gl) throw new Error('WebGL unavailable');
    await gl.makeXRCompatible();
    if (request !== operation) return;
    const layer = new XRWebGLLayer(session,gl);
    session.updateRenderState({baseLayer:layer});
    const space = await session.requestReferenceSpace('local');
    if (request !== operation) return;
    overlay.classList.add('active');
    const capture = $('xr-capture');
    const instruction = $('xr-status');
    capture.disabled = true;
    instruction.textContent='حرّك الموبايل شوي، وخلّي واجهة الصندوق بنص الإطار.';
    let takeReading = false;
    let reading;
    capture.onclick = () => { takeReading=true; };
    session.addEventListener('end', () => {
      if (xr !== session) return;
      xr = null;
      overlay.classList.remove('active');
      capture.onclick=null;
      if (request !== operation) return;
      $('open').disabled=false;
      if (reading) save('xr',reading);
      else if (!takeReading) say('تم إيقاف الكاميرا.');
    },{once:true});
    function frame(_time, current) {
      const pose = current.getViewerPose(space);
      const view = pose?.views[0];
      gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      const depth = view && current.getDepthInformation(view);
      capture.disabled = !depth;
      if (takeReading && depth) {
        const width=120, height=120;
        const values=new Float32Array(width*height);
        for(let y=0;y<height;y++) {
          for(let x=0;x<width;x++) values[y*width+x]=depth.getDepthInMeters((x+.5)/width,(y+.5)/height);
        }
        const map={values,width,height};
        const projection=view.projectionMatrix;
        reading=dimensions(map,depthBounds(map),Math.abs(projection[0])/2,Math.abs(projection[5])/2);
        takeReading=false;
        if (reading) { session.end().catch(console.error); return; }
        instruction.textContent='ما تميّزت الحواف بالعمق. خلّي الخلفية أبعد ووجّه الكاميرا بشكل مستقيم.';
      }
      session.requestAnimationFrame(frame);
    }
    session.requestAnimationFrame(frame);
  } catch(error) {
    console.error(error);
    if (session) await session.end().catch(() => {});
    if (xr === session) xr=null;
    overlay.classList.remove('active');
    if (request !== operation) return;
    $('open').disabled=false;
    say('ما اشتغل WebXR Depth على هذا الجهاز أو المتصفح. جرّب تبويبة Depth Anything V2 أو OpenCV.js.');
  }
}

controls.forEach(button=>button.addEventListener('click',()=>activate(button.dataset.method)));
$('open').addEventListener('click',openCamera);
$('close').addEventListener('click',()=>{
  operation++;
  closeCamera();
  show('placeholder');
  $('open').disabled=false;
  say('تم إيقاف الكاميرا.');
});
$('xr-close').addEventListener('click',()=>xr?.end().catch(console.error));
$('native-button').addEventListener('click',()=>$('native').click());
$('capture').addEventListener('click',()=>{
  if (!video.videoWidth || !video.videoHeight) return;
  frameToPhoto(video,video.videoWidth,video.videoHeight);
  closeCamera();
  show('photo');
  analyze();
});
$('native').addEventListener('change',async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if (!file || method==='xr') return;
  const request=++operation;
  try {
    const image=await createImageBitmap(file,{imageOrientation:'from-image'});
    if (request===operation) {
      frameToPhoto(image,image.width,image.height);
      show('photo');
      analyze();
    }
    image.close();
  } catch { if (request===operation) say('ما گدرت أفتح الصورة الملتقطة. جرّب التصوير مرة ثانية.'); }
});
window.addEventListener('pagehide',()=>{
  operation++;
  closeCamera();
  xr?.end().catch(()=>{});
  show('placeholder');
  $('open').disabled=false;
});
activate('xr');
