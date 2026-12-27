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

function isLosslessSource(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const fmtParam = (url.searchParams.get('format') || '').toLowerCase();
    const path = url.pathname.toLowerCase();
    return (
      fmtParam === 'png' ||
      fmtParam === 'webp' ||
      path.endsWith('.png') ||
      path.endsWith('.webp')
    );
  } catch {
    return false;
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
 * 원본 이미지 확장자 및 세로 높이를 분석해 최적의 포맷(JPG 또는 PNG)으로 자동 병합합니다.
 * - 원본 중 하나라도 PNG/WebP이거나, 이미지 간 세로 높이가 달라 투명 여백이 생기면 -> 무손실 PNG
 * - 모두 JPG이고 세로 높이가 일치하면 -> 고화질 JPG (quality 0.95)
 */
export async function mergePhotosAuto(photoUrls) {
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
  const hasUnevenHeights = images.some((img) => img.naturalHeight !== maxHeight);
  const hasPngOrWebp = photoUrls.some(isLosslessSource);

  const usePng = hasPngOrWebp || hasUnevenHeights;
  const ext = usePng ? 'png' : 'jpg';
  const mimeType = usePng ? 'image/png' : 'image/jpeg';
  const quality = usePng ? undefined : 0.95;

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

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) {
          reject(new Error('병합 이미지를 생성하지 못했습니다.'));
          return;
        }
        resolve(b);
      },
      mimeType,
      quality
    );
  });

  return { blob, ext, mimeType };
}
