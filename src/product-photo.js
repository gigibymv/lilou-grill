import { maxProductPhotoBytes } from '../product-media.mjs';

const maxOriginalBytes = 20 * 1024 * 1024;

function jpeg(canvas, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function productPhoto(file) {
  if (file.size > maxOriginalBytes) throw new Error('Choisissez une image de 20 Mo maximum.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Ce fichier ne peut pas être ouvert. Essayez une photo JPEG ou PNG.');
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    for (const [maxEdge, quality] of [[1440, .84], [1080, .75], [760, .65]]) {
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await jpeg(canvas, quality);
      if (blob?.type === 'image/jpeg' && blob.size <= maxProductPhotoBytes) return await base64(blob);
    }
    throw new Error('La photo est trop volumineuse. Choisissez une image plus petite.');
  } finally {
    bitmap.close();
  }
}
