// photo.js - captura de foto pequena para tareas que "requieren foto".
//
// IMPORTANTE: takePhoto() debe llamarse DIRECTAMENTE dentro del manejador del
// click/toque, ANTES de cualquier await (iOS Safari/PWA y Chrome solo abren el
// selector/camara si input.click() ocurre en la activacion del usuario):
//
//   boton.addEventListener('click', async () => {
//     const foto = await takePhoto();   // primera cosa que se hace
//     if (foto) { ... }
//   });
//
// Devuelve un data URL 'data:image/jpeg;base64,...' con length <= maxBytes, o
// null si se cancela o falla algo. Nunca lanza. No deja nodos ni listeners.

const MIN_QUALITY = 0.35;

export function photoSupported() {
  try {
    return typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      typeof FileReader !== 'undefined' &&
      !!document.createElement('canvas').getContext &&
      (typeof createImageBitmap === 'function' || typeof Image !== 'undefined');
  } catch (e) {
    return false;
  }
}

export async function takePhoto({ maxSide = 640, quality = 0.6, maxBytes = 90000 } = {}) {
  try {
    const file = await pickFile();
    if (!file) return null;
    return await compressImage(file, { maxSide, quality, maxBytes });
  } catch (e) {
    return null;
  }
}

// Abre la camara/selector y resuelve con el File o null. Siempre se resuelve.
// Importante: se ejecuta de forma sincrona hasta input.click() (sin await antes).
function pickFile() {
  return new Promise((resolve) => {
    let input = null;
    let done = false;
    let timer = null;
    let sawBlur = false;

    const finish = (file) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        input.removeEventListener('change', onChange);
        input.removeEventListener('cancel', onCancel);
        window.removeEventListener('focus', onReturn);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVis);
        if (input.parentNode) input.parentNode.removeChild(input);
      } catch (e) { /* nada */ }
      input = null;
      resolve(file || null);
    };

    const onChange = () => {
      const f = input && input.files && input.files[0];
      finish(f || null);
    };
    const onCancel = () => finish(null);
    // Respaldo: al volver a la pagina sin evento change, esperar un poco y
    // asumir cancelacion (en algunos navegadores 'change' llega tras 'focus').
    const armFallback = () => {
      if (done) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (input && input.files && input.files[0]) finish(input.files[0]);
        else finish(null);
      }, 1500);
    };
    const onBlur = () => { sawBlur = true; };
    const onReturn = () => { if (sawBlur) armFallback(); };
    const onVis = () => {
      if (document.visibilityState === 'hidden') sawBlur = true;
      else if (sawBlur) armFallback();
    };

    try {
      input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.setAttribute('capture', 'environment');
      input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
      input.setAttribute('aria-hidden', 'true');
      input.tabIndex = -1;
      input.addEventListener('change', onChange);
      input.addEventListener('cancel', onCancel);
      window.addEventListener('blur', onBlur);
      window.addEventListener('focus', onReturn);
      document.addEventListener('visibilitychange', onVis);
      // En iOS el input debe estar en el DOM para disparar change de forma fiable.
      (document.body || document.documentElement).appendChild(input);
      input.click();
    } catch (e) {
      finish(null);
    }
  });
}

async function decode(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => { try { bmp.close(); } catch (e) {} } };
    } catch (e) { /* cae al Image */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('decode'));
      img.src = url;
    });
    // Los navegadores modernos aplican EXIF al dibujar <img> (image-orientation: from-image).
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, close: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toJpegDataUrl(canvas, q) {
  return canvas.toDataURL('image/jpeg', q);
}

// Comprime un Blob/File de imagen a data URL JPEG <= maxBytes (longitud total
// del string). Devuelve null si falla.
export async function compressImage(blob, { maxSide = 640, quality = 0.6, maxBytes = 90000 } = {}) {
  let dec = null;
  try {
    dec = await decode(blob);
    if (!dec.w || !dec.h) return null;
    let side = Math.max(16, Math.round(maxSide));
    let q = Math.min(0.95, Math.max(MIN_QUALITY, quality));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    for (let guard = 0; guard < 20; guard++) {
      const scale = Math.min(1, side / Math.max(dec.w, dec.h));
      const w = Math.max(1, Math.round(dec.w * scale));
      const h = Math.max(1, Math.round(dec.h * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#fff'; // JPEG no tiene alfa
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(dec.src, 0, 0, w, h);

      // Bajar calidad hasta MIN_QUALITY con el tamano actual.
      for (;;) {
        const url = toJpegDataUrl(canvas, q);
        if (!url.startsWith('data:image/jpeg')) return null; // sin soporte JPEG
        if (url.length <= maxBytes) return url;
        if (q <= MIN_QUALITY + 1e-6) break;
        q = Math.max(MIN_QUALITY, q - 0.1);
      }
      // Aun grande: reducir lado un 20% y volver a intentar.
      if (side <= 64) return null;
      side = Math.round(side * 0.8);
    }
    return null;
  } catch (e) {
    return null;
  } finally {
    if (dec) dec.close();
  }
}
