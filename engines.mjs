const runtimeURL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const modelURL = 'https://huggingface.co/pstic/spatialthings-onnx/resolve/main/depth_anything_v2_metric_indoor_small.onnx?download=true';
const cvURL = 'https://docs.opencv.org/4.10.0/opencv.js';

let model;
let library;

async function loadModel() {
  const ort = await import(runtimeURL + 'ort.min.mjs');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = runtimeURL;
  const session = await ort.InferenceSession.create(modelURL, {executionProviders:['wasm']});
  return {ort, session};
}

export async function predictDepth(photo, progress) {
  progress('جاري تحميل نموذج العمق. أول مرة يحتاج تنزيل قرابة ٩٩ ميغابايت.');
  model ??= loadModel().catch(error => { model = null; throw error; });
  const {ort, session} = await model;
  progress('جاري تحليل الصورة على جهازك…');
  const meta = session.inputMetadata?.[0];
  const shape = meta?.shape ?? [1,3,518,518];
  const width = Number(shape[3]) || 518;
  const height = Number(shape[2]) || 518;
  const input = document.createElement('canvas');
  input.width = width; input.height = height;
  const context = input.getContext('2d', {willReadFrequently:true});
  context.drawImage(photo,0,0,width,height);
  const {data} = context.getImageData(0,0,width,height);
  const pixels = width*height;
  const color = new Float32Array(pixels*3);
  const means = [.485,.456,.406];
  const deviations = [.229,.224,.225];
  for (let channel = 0; channel < 3; channel++) {
    for (let i=0; i<pixels; i++) {
      color[channel*pixels+i] = (data[i*4+channel]/255-means[channel])/deviations[channel];
    }
  }

  const tensor = new ort.Tensor('float32',color,[1,3,height,width]);
  const output = await session.run({[session.inputNames[0]]:tensor});
  const depth = output[session.outputNames[0]];
  const [dh,dw] = depth.dims.slice(-2);
  if (!dw || !dh || depth.data.length !== dh*dw) throw new Error('Unexpected depth map');
  // Keep the foreground search bounded on mobile, with coordinates normalized to the photo.
  const step = Math.max(1,Math.ceil(Math.max(dw,dh)/160));
  const map = {width:Math.floor(dw/step),height:Math.floor(dh/step)};
  map.values = new Float32Array(map.width*map.height);
  for(let y=0;y<map.height;y++) {
    for(let x=0;x<map.width;x++) {
      map.values[y*map.width+x]=depth.data[Math.floor((y+.5)*dh/map.height)*dw+Math.floor((x+.5)*dw/map.width)];
    }
  }
  return map;
}

function loadOpenCV() {
  return new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = cvURL;
    const timeout = setTimeout(() => done(new Error('OpenCV load timed out')), 30000);
    function done(error, result) {
      clearTimeout(timeout);
      if (error) { script.remove(); reject(error); }
      else resolve(result);
    }
    script.onerror = () => done(new Error('OpenCV download failed'));
    script.onload = async () => {
      try {
        const cv = await window.cv;
        if (cv?.Mat) done(null,cv);
        else if (cv) cv.onRuntimeInitialized = () => done(null,cv);
        else done(new Error('OpenCV is unavailable'));
      } catch (error) { done(error); }
    };
    document.head.append(script);
  });
}

export async function contourBounds(photo) {
  library ??= loadOpenCV().catch(error => { library = null; throw error; });
  const cv = await library;
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 520/Math.max(photo.width,photo.height));
  canvas.width=Math.round(photo.width*scale);
  canvas.height=Math.round(photo.height*scale);
  canvas.getContext('2d').drawImage(photo,0,0,canvas.width,canvas.height);
  const input = cv.imread(canvas);
  const gray = new cv.Mat(), edges = new cv.Mat(), hierarchy = new cv.Mat();
  const contours = new cv.MatVector();
  try {
    cv.cvtColor(input,gray,cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray,gray,new cv.Size(5,5),0);
    cv.Canny(gray,edges,55,140);
    cv.findContours(edges,contours,hierarchy,cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE);
    const {width,height}=canvas;
    let largest = 0, bounds = null;
    for (let i=0;i<contours.size();i++) {
      const contour = contours.get(i);
      const polygon = new cv.Mat();
      try {
        const area = Math.abs(cv.contourArea(contour));
        if (area <= Math.max(largest,width*height*.02) || area > width*height*.65) continue;
        cv.approxPolyDP(contour,polygon,.024*cv.arcLength(contour,true),true);
        if (polygon.rows !== 4 || !cv.isContourConvex(polygon) ||
            cv.pointPolygonTest(polygon,new cv.Point(width/2,height/2),false) <= 0) continue;
        const {x,y,width:w,height:h}=cv.boundingRect(polygon);
        if (x<width*.07 || y<height*.07 || x+w>width*.93 || y+h>height*.93) continue;
        largest = area;
        bounds = {left:x/width,right:(x+w)/width,top:y/height,bottom:(y+h)/height};
      } finally { contour.delete(); polygon.delete(); }
    }
    return bounds;
  } finally { [input,gray,edges,hierarchy,contours].forEach(mat=>mat.delete()); }
}
