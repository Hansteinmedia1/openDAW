// The picture being rendered: a looping video (file or webcam) or a still image.

export const video = document.createElement('video');
Object.assign(video, { loop: true, muted: true, playsInline: true, crossOrigin: 'anonymous' });

/** Size of the current source in pixels, updated as frames are uploaded. */
export const size = { w: 960, h: 540 };

let src = { kind: 'still', el: placeholder(), dirty: true };   // { kind: 'video' | 'still', el, dirty }

function placeholder() {
  const c = document.createElement('canvas');
  c.width = 960; c.height = 540;
  const x = c.getContext('2d');
  x.fillStyle = '#2a2a2a'; x.fillRect(0, 0, 960, 540);
  const blob = (cx, cy, r, a) => {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 960, 540);
  };
  blob(600, 260, 260, 1); blob(250, 380, 200, 0.7); blob(800, 100, 150, 0.5);
  x.strokeStyle = '#000'; x.lineWidth = 28;
  x.beginPath(); x.arc(600, 260, 130, 0, Math.PI * 2); x.stroke();
  x.fillStyle = '#000'; x.font = 'bold 54px sans-serif'; x.textAlign = 'center';
  x.fillText('DROP A VIDEO', 480, 480);
  return c;
}

function playVideo() {
  video.play();
  src = { kind: 'video', el: video };
}

/** Offline rendering: the video element is the source but is stepped by seeking, not played. */
export function useVideoPaused() {
  video.pause();
  src = { kind: 'video', el: video };
}

export function loadFile(f) {
  if (!f) return;
  const url = URL.createObjectURL(f);
  if (f.type.startsWith('image/')) {
    const img = new Image();
    img.onload = () => { src = { kind: 'still', el: img, dirty: true }; video.pause(); };
    img.src = url;
  } else {
    video.srcObject = null;
    video.src = url;
    playVideo();
  }
}

export async function useWebcam() {
  const s = await navigator.mediaDevices.getUserMedia({ video: { width: 1920, height: 1080 } });
  video.src = '';
  video.srcObject = s;
  playVideo();
}

/** ?src=relative/or/absolute-url loads a clip or image straight away (handy for testing). */
export function loadURL(url) {
  if (/\.(png|jpe?g|webp|gif)$/i.test(url)) {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { src = { kind: 'still', el: img, dirty: true }; };
    img.src = url;
  } else {
    video.src = url;
    playVideo();
  }
}

/** Uploads the current frame to the bound texture when there is something new. */
export function uploadSource(gl) {
  if (src.kind === 'video') {
    if (video.readyState < 2 || !video.videoWidth) return;
    size.w = video.videoWidth; size.h = video.videoHeight;
  } else {
    if (!src.dirty) return;
    src.dirty = false;
    size.w = src.el.naturalWidth || src.el.width; size.h = src.el.naturalHeight || src.el.height;
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src.el);
  gl.generateMipmap(gl.TEXTURE_2D);
}
