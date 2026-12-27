const MAX_PIXELS = 48_000_000;
const RAW_WORKER_BASE = (import.meta.env.VITE_WORKER_URL || '').replace(/\/+$/, '');
const WORKER_BASE = RAW_WORKER_BASE || (import.meta.env.DEV ? '' : null);

function withOrigParam(rawUrl) {
  try {
    const url = new URL(rawUrl);
    url.searchParams.set('name', 'orig');
    return url.toString();
  } catch {
    return rawUrl;
  }
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지 로드 실패'));
    img.src = src;
  });
}

async function loadBestPhoto(rawUrl) {
  const candidates = [...new Set([withOrigParam(rawUrl), rawUrl])];
  if (WORKER_BASE !== null) {
    candidates.push(`${WORKER_BASE}/api/proxy?${new URLSearchParams({ url: withOrigParam(rawUrl) })}`);
    candidates.push(`${WORKER_BASE}/api/proxy?${new URLSearchParams({ url: rawUrl })}`);
  }

  for (const candidate of candidates) {
    try {
      const img = await loadImageElement(candidate);
      if (img.naturalWidth * img.naturalHeight > MAX_PIXELS) {
        throw new Error('LIMIT_EXCEEDED');
      }
      return img;
    } catch (err) {
      if (err.message === 'LIMIT_EXCEEDED') {
        throw new Error('사진 해상도가 처리 한도(4,800만 픽셀)를 초과합니다.');
      }
    }
  }

  throw new Error('사진을 가져올 수 없습니다.');
}

/**
 * 브라우저 HTML5 Canvas를 사용해 여러 장의 X 사진을 가로(왼쪽->오른쪽, 상단 정렬)로 병합하여 PNG Blob으로 반환합니다.
 */
export async function mergePhotosToPng(photoUrls) {
  if (!Array.isArray(photoUrls) || photoUrls.length < 2) {
    throw new Error('합칠 사진이 두 장 이상 필요합니다.');
  }

  const images = [];
  for (const rawUrl of photoUrls) {
    const img = await loadBestPhoto(rawUrl);
    images.push(img);

    const totalW = images.reduce((acc, item) => acc + item.naturalWidth, 0);
    const maxH = Math.max(...images.map((item) => item.naturalHeight));
    if (totalW * maxH > MAX_PIXELS) {
      throw new Error('병합 이미지가 4,800만 픽셀을 초과합니다.');
    }
  }

  const totalWidth = images.reduce((sum, img) => sum + img.naturalWidth, 0);
  const maxHeight = Math.max(...images.map((img) => img.naturalHeight));

  const canvas = document.createElement('canvas');
  canvas.width = totalWidth;
  canvas.height = maxHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('브라우저 캔버스를 초기화할 수 없습니다.');
  }

  let left = 0;
  for (const img of images) {
    ctx.drawImage(img, left, 0);
    left += img.naturalWidth;
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('PNG 이미지를 생성하지 못했습니다.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}
