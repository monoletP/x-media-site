const API_HEADERS = { 'User-Agent': 'x-media-site/1.0' };
const MAX_MEDIA_BYTES = 128 * 1024 * 1024;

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

async function resolveSyndication(id, token) {
  try {
    const target = new URL('https://cdn.syndication.twimg.com/tweet-result');
    target.searchParams.set('id', id);
    target.searchParams.set('lang', 'en');
    target.searchParams.set('token', token);

    const res = await fetch(target.toString(), { headers: API_HEADERS });
    if (res.status === 404) return { status: 'not_found', photos: [], clips: [] };
    if (!res.ok) return { status: 'error', photos: [], clips: [] };

    const data = await res.json();
    if (!data || typeof data !== 'object' || String(data.id_str) !== id) {
      return { status: 'not_found', photos: [], clips: [] };
    }

    const media = Array.isArray(data.mediaDetails) ? data.mediaDetails : [];
    let photos = media.filter((m) => m?.type === 'photo').map((m) => m?.media_url_https);
    if (photos.length === 0 && Array.isArray(data.photos)) {
      photos = data.photos.map((p) => p?.url);
    }
    photos = photos.filter((p) => trusted(p, 'pbs.twimg.com') && p.includes('/media/'));

    const videos = media
      .filter((m) => m?.type === 'video' || m?.type === 'animated_gif')
      .map((m) => [m?.video_info || {}, m?.media_url_https]);

    if (videos.length === 0 && data.video) {
      videos.push([data.video, data.video.poster]);
    }

    const clips = [];
    for (const [video, poster] of videos) {
      const clip = pickClip(video?.variants, poster);
      if (clip) clips.push(clip);
    }

    return { status: 'ok', photos, clips };
  } catch {
    return { status: 'error', photos: [], clips: [] };
  }
}

async function resolveFxTwitter(id) {
  try {
    const res = await fetch(`https://api.fxtwitter.com/status/${id}`, { headers: API_HEADERS });
    if ([401, 403, 404].includes(res.status)) return { status: 'not_found', photos: [], clips: [] };
    if (!res.ok) return { status: 'error', photos: [], clips: [] };

    const data = await res.json();
    if (!data || typeof data !== 'object') return { status: 'error', photos: [], clips: [] };
    if ([401, 403, 404].includes(data.code)) return { status: 'not_found', photos: [], clips: [] };

    const tweet = data.tweet;
    if (!tweet || typeof tweet !== 'object' || String(tweet.id) !== id) {
      return { status: 'not_found', photos: [], clips: [] };
    }

    const media = tweet.media || {};
    const photos = (media.photos || [])
      .map((p) => p?.url)
      .filter((p) => trusted(p, 'pbs.twimg.com') && p.includes('/media/'));

    const clips = [];
    for (const video of media.videos || []) {
      if (!video || typeof video !== 'object') continue;
      const clip = pickClip(video.variants, video.thumbnail_url, video.url, video.format);
      if (clip) clips.push(clip);
    }

    return { status: 'ok', photos, clips };
  } catch {
    return { status: 'error', photos: [], clips: [] };
  }
}

async function resolveVxTwitter(id) {
  try {
    const res = await fetch(`https://api.vxtwitter.com/Twitter/status/${id}`, { headers: API_HEADERS });
    if ([401, 403, 404].includes(res.status)) return { status: 'not_found', photos: [], clips: [] };
    if (!res.ok) return { status: 'error', photos: [], clips: [] };

    const data = await res.json();
    if (!data || typeof data !== 'object' || String(data.tweetID) !== id) {
      return { status: data?.error ? 'not_found' : 'error', photos: [], clips: [] };
    }

    const photos = [];
    const clips = [];
    for (const item of data.media_extended || []) {
      if (!item || typeof item !== 'object') continue;
      const kind = item.type;
      const url = item.url;
      if ((kind === 'image' || kind === 'photo') && trusted(url, 'pbs.twimg.com') && url.includes('/media/')) {
        photos.push(url);
      } else if (kind === 'video' || kind === 'gif' || kind === 'animated_gif') {
        const clip = pickClip(null, item.thumbnail_url, url);
        if (clip) clips.push(clip);
      }
    }

    return { status: 'ok', photos, clips };
  } catch {
    return { status: 'error', photos: [], clips: [] };
  }
}

async function resolvePost(id, token) {
  const syn = await resolveSyndication(id, token);
  if (syn.status === 'ok' && (syn.photos.length > 0 || syn.clips.length > 0)) {
    return syn;
  }

  const fallbacks = [];
  for (const resolver of [resolveFxTwitter, resolveVxTwitter]) {
    const res = await resolver(id);
    fallbacks.push(res.status);
    if (res.status === 'ok' && (res.photos.length > 0 || res.clips.length > 0)) {
      return res;
    }
  }

  if (syn.status === 'ok' || fallbacks.includes('ok')) {
    return { photos: [], clips: [] };
  }
  if (fallbacks.includes('not_found')) {
    const err = new Error('공개 게시물을 확인할 수 없습니다.');
    err.status = 404;
    throw err;
  }
  const err = new Error('X에서 게시물을 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
  err.status = 502;
  throw err;
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowedRaw = (env?.ALLOWED_ORIGINS || '*').trim();

  let allowOrigin = '*';
  if (allowedRaw !== '*') {
    const allowedList = allowedRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (allowedList.includes(origin)) {
      allowOrigin = origin;
    } else if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
      allowOrigin = origin;
    } else {
      allowOrigin = allowedList[0] || '';
    }
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

function jsonResponse(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
    },
  });
}

export default {
  async fetch(request, env) {
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ detail: '허용되지 않은 메서드입니다.' }, 405, corsHeaders);
    }

    // Origin check when ALLOWED_ORIGINS is strictly configured
    const origin = request.headers.get('Origin');
    if (
      env?.ALLOWED_ORIGINS &&
      env.ALLOWED_ORIGINS.trim() !== '*' &&
      origin &&
      corsHeaders['Access-Control-Allow-Origin'] !== origin
    ) {
      return jsonResponse({ detail: '허용되지 않은 출처(Origin)입니다.' }, 403, corsHeaders);
    }

    const url = new URL(request.url);

    // 1) GET /api/post?id=...&token=...
    if (url.pathname === '/api/post') {
      const id = url.searchParams.get('id') || '';
      const token = url.searchParams.get('token') || '';

      if (!/^[0-9]{1,20}$/.test(id) || !/^[a-z0-9]{1,40}$/.test(token)) {
        return jsonResponse({ detail: '잘못된 게시물 요청 파라미터입니다.' }, 400, corsHeaders);
      }

      try {
        const { photos, clips } = await resolvePost(id, token);
        return jsonResponse({ photos, clips }, 200, corsHeaders);
      } catch (err) {
        return jsonResponse({ detail: err.message || '오류가 발생했습니다.' }, err.status || 502, corsHeaders);
      }
    }

    // 2) GET /api/proxy?url=https://video.twimg.com/... (or pbs.twimg.com fallback)
    if (url.pathname === '/api/proxy') {
      const target = url.searchParams.get('url') || '';
      const isAllowedTarget =
        trusted(target, 'video.twimg.com') || trusted(target, 'pbs.twimg.com');

      if (!isAllowedTarget) {
        return jsonResponse({ detail: '허용되지 않은 미디어 주소입니다.' }, 400, corsHeaders);
      }

      try {
        const upstream = await fetch(target, { headers: API_HEADERS });
        if (!upstream.ok) {
          return jsonResponse({ detail: 'X에서 미디어를 가져오지 못했습니다.' }, 502, corsHeaders);
        }

        const contentLength = Number(upstream.headers.get('content-length') || 0);
        if (contentLength > MAX_MEDIA_BYTES) {
          return jsonResponse({ detail: '원본 파일이 128 MiB를 초과합니다.' }, 413, corsHeaders);
        }

        const headers = new Headers(corsHeaders);
        headers.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
        if (contentLength > 0) {
          headers.set('Content-Length', String(contentLength));
        }
        headers.set('Cache-Control', 'public, max-age=3600');

        return new Response(upstream.body, {
          status: 200,
          headers,
        });
      } catch {
        return jsonResponse({ detail: '미디어 스트림을 가져오는 중 오류가 발생했습니다.' }, 502, corsHeaders);
      }
    }

    return jsonResponse(
      { status: 'ok', service: 'x-media-proxy', endpoints: ['/api/post', '/api/proxy'] },
      200,
      corsHeaders
    );
  },
};
