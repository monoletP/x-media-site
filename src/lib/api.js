const RAW_WORKER_BASE = (import.meta.env.VITE_WORKER_URL || '').replace(/\/+$/, '');
// 로컬 개발 서버(npm run dev)에서는 VITE_WORKER_URL을 따로 지정하지 않아도 Vite 내장 미들웨어(/api/*)를 자동 사용합니다.
const WORKER_BASE = RAW_WORKER_BASE || (import.meta.env.DEV ? '' : null);

function trusted(url, host) {
  return typeof url === 'string' && url.startsWith(`https://${host}/`) && !url.includes('\\');
}

function isMp4(url, ...types) {
  if (!trusted(url, 'video.twimg.com')) return false;
  if (types.includes('video/mp4')) return true;
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.mp4');
  } catch {
    return false;
  }
}

function quality(variant) {
  const src = variant?.url || variant?.src || '';
  const match = src.match(/\/(\d+)x(\d+)\//);
  const area = match ? Number(match[1]) * Number(match[2]) : 0;
  const bitrate = Number(variant?.bitrate || variant?.bit_rate || 0);
  return { bitrate, area };
}

function pickClip(variants, poster = null, fallbackUrl = null, fallbackType = null) {
  const candidates = [];
  for (const v of variants || []) {
    const url = v?.url || v?.src;
    if (isMp4(url, v?.type, v?.content_type)) {
      candidates.push(v);
    }
  }

  let url = null;
  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      const qa = quality(a);
      const qb = quality(b);
      if (qb.bitrate !== qa.bitrate) return qb.bitrate - qa.bitrate;
      return qb.area - qa.area;
    });
    url = candidates[0].url || candidates[0].src;
  } else if (isMp4(fallbackUrl, fallbackType)) {
    url = fallbackUrl;
  } else {
    return null;
  }

  return {
    url,
    poster: trusted(poster, 'pbs.twimg.com') ? poster : null,
  };
}

export function parsePostUrl(input) {
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('x.com 또는 twitter.com 게시물의 전체 링크를 입력하세요.');
  }

  const match = url.pathname.match(/^\/(?:[\w]+|i\/web)\/status\/(\d{1,20})(?:\/|$)/);
  if (
    !/^https?:$/.test(url.protocol) ||
    !/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.hostname) ||
    !match
  ) {
    throw new Error('x.com 또는 twitter.com 게시물의 전체 링크를 입력하세요.');
  }

  const id = match[1];
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/0+|\./g, '');
  return { id, token };
}

async function resolveFxTwitterDirect(id) {
  const res = await fetch(`https://api.fxtwitter.com/status/${id}`);
  if ([401, 403, 404].includes(res.status)) return { status: 'not_found', photos: [], clips: [] };
  if (!res.ok) return { status: 'error', photos: [], clips: [] };

  const data = await res.json();
  if ([401, 403, 404].includes(data?.code)) return { status: 'not_found', photos: [], clips: [] };
  const tweet = data?.tweet;
  if (!tweet || String(tweet.id) !== id) return { status: 'not_found', photos: [], clips: [] };

  const media = tweet.media || {};
  const photos = (media.photos || [])
    .map((p) => p?.url)
    .filter((p) => trusted(p, 'pbs.twimg.com') && p.includes('/media/'));

  const clips = [];
  for (const video of media.videos || []) {
    const clip = pickClip(video?.variants, video?.thumbnail_url, video?.url, video?.format);
    if (clip) clips.push(clip);
  }
  return { status: 'ok', photos, clips };
}

async function resolveVxTwitterDirect(id) {
  const res = await fetch(`https://api.vxtwitter.com/Twitter/status/${id}`);
  if ([401, 403, 404].includes(res.status)) return { status: 'not_found', photos: [], clips: [] };
  if (!res.ok) return { status: 'error', photos: [], clips: [] };

  const data = await res.json();
  if (!data || String(data.tweetID) !== id) {
    return { status: data?.error ? 'not_found' : 'error', photos: [], clips: [] };
  }

  const photos = [];
  const clips = [];
  for (const item of data.media_extended || []) {
    const kind = item?.type;
    const url = item?.url;
    if ((kind === 'image' || kind === 'photo') && trusted(url, 'pbs.twimg.com') && url.includes('/media/')) {
      photos.push(url);
    } else if (kind === 'video' || kind === 'gif' || kind === 'animated_gif') {
      const clip = pickClip(null, item?.thumbnail_url, url);
      if (clip) clips.push(clip);
    }
  }
  return { status: 'ok', photos, clips };
}

/**
 * 게시물 미디어 조회:
 * 1순위: VITE_WORKER_URL이 설정되어 있으면 Worker(/api/post) 호출 (syndication + fx/vx 폴백 모두 지원)
 * 2순위: Worker 미설정 또는 네트워크 실패 시 브라우저에서 fxtwitter -> vxtwitter 직접 호출 폴백
 */
export async function fetchPostMedia(id, token) {
  if (WORKER_BASE !== null) {
    try {
      const params = new URLSearchParams({ id, token });
      const res = await fetch(`${WORKER_BASE}/api/post?${params}`);
      if (res.ok) {
        return await res.json();
      }
      if (res.status === 404) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || '공개 게시물을 확인할 수 없습니다.');
      }
    } catch (err) {
      if (err.message === '공개 게시물을 확인할 수 없습니다.') throw err;
      // Worker 장애 시 클라이언트 직접 조회로 폴백
    }
  }

  const statuses = [];
  for (const resolver of [resolveFxTwitterDirect, resolveVxTwitterDirect]) {
    try {
      const res = await resolver(id);
      statuses.push(res.status);
      if (res.status === 'ok' && (res.photos.length > 0 || res.clips.length > 0)) {
        return { photos: res.photos, clips: res.clips };
      }
    } catch {
      statuses.push('error');
    }
  }

  if (statuses.includes('ok')) {
    return { photos: [], clips: [] };
  }
  if (statuses.includes('not_found')) {
    throw new Error('공개 게시물을 확인할 수 없습니다.');
  }
  throw new Error('X에서 게시물을 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
}

/**
 * 미디어 바이트(Blob) 다운로드 (주로 video.twimg.com MP4 스트림):
 * Cloudflare Worker 프록시(/api/proxy)를 통해 CORS 제약 없이 가져옵니다.
 */
export async function fetchMediaBlob(targetUrl, onProgress) {
  if (WORKER_BASE === null) {
    throw new Error(
      '동영상 다운로드/변환을 위해 Cloudflare Worker 주소(VITE_WORKER_URL) 설정이 필요합니다.'
    );
  }

  const proxyUrl = `${WORKER_BASE}/api/proxy?${new URLSearchParams({ url: targetUrl })}`;
  const res = await fetch(proxyUrl);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || 'X에서 미디어를 가져오지 못했습니다.');
  }

  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !total || !onProgress) {
    return await res.blob();
  }

  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress(Math.min(100, Math.round((received / total) * 100)));
  }

  return new Blob(chunks, { type: res.headers.get('content-type') || 'video/mp4' });
}

export function hasWorkerConfigured() {
  return WORKER_BASE !== null;
}
