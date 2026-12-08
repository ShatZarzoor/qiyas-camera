export function median(values) {
  if (!values.length) return NaN;
  const sorted = values.slice().sort((a,b) => a-b);
  return sorted[Math.floor(sorted.length / 2)];
}

function centerDepth({ values, width, height }) {
  const samples = [];
  for (let y = Math.floor(height*.46); y < height*.54; y++) {
    for (let x = Math.floor(width*.46); x < width*.54; x++) {
      const z = values[y*width+x];
      if (z > .15 && z < 8) samples.push(z);
    }
  }
  return median(samples);
}

// Isolate the surface around the crosshair using its distance.
export function depthBounds(map) {
  const {values, width, height} = map;
  const z = centerDepth(map);
  if (!Number.isFinite(z)) return null;
  const tolerance = Math.max(.025, z*.055);
  const px = Math.floor(width/2);
  const py = Math.floor(height/2);
  const seen = new Uint8Array(width*height);
  const queue = [];
  const fits = i => !seen[i] && Math.abs(values[i]-z) <= tolerance;
  for (let y = py-1; y <= py+1; y++) {
    for (let x = px-1; x <= px+1; x++) {
      const i = y*width+x;
      if (fits(i)) { seen[i] = 1; queue.push(i); }
    }
  }
  let left = width, right = 0, top = height, bottom = 0;
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    const x = current % width;
    const y = Math.floor(current/width);
    left = Math.min(left,x); right = Math.max(right,x);
    top = Math.min(top,y); bottom = Math.max(bottom,y);
    for (const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny*width+nx;
      if (fits(next)) { seen[next]=1; queue.push(next); }
    }
  }
  const area = (right-left+1)*(bottom-top+1);
  if (queue.length < area*.65 || left < 3 || top < 3 || right > width-4 || bottom > height-4 ||
      right-left < width*.09 || bottom-top < height*.09 || right-left > width*.8 || bottom-top > height*.8) return null;
  return {left:left/width, right:(right+1)/width, top:top/height, bottom:(bottom+1)/height, z};
}

export function dimensions(map, bounds, horizontalFocal, verticalFocal) {
  if (!bounds || !(horizontalFocal > 0) || !(verticalFocal > 0)) return null;
  const z = bounds.z ?? centerDepth(map);
  if (!(z > .15 && z < 8)) return null;
  const width = 100*z*(bounds.right-bounds.left)/horizontalFocal;
  const height = 100*z*(bounds.bottom-bounds.top)/verticalFocal;
  if (![width,height].every(value => Number.isFinite(value) && value > 0)) return null;
  return {width,height,bounds};
}
