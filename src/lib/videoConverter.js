import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

let ffmpegInstance = null;
let loadingPromise = null;

const CORE_VERSION = '0.12.10';
const CORE_BASE_URL = `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`;

async function getFFmpeg(onStatus) {
  if (ffmpegInstance?.loaded) {
    return ffmpegInstance;
  }
  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    onStatus?.('브라우저 변환 엔진(FFmpeg WebAssembly)을 처음 불러오는 중입니다…');
    const ffmpeg = new FFmpeg();

    const [coreURL, wasmURL] = await Promise.all([
      toBlobURL(`${CORE_BASE_URL}/ffmpeg-core.js`, 'text/javascript'),
      toBlobURL(`${CORE_BASE_URL}/ffmpeg-core.wasm`, 'application/wasm'),
    ]);

    await ffmpeg.load({ coreURL, wasmURL });
    ffmpegInstance = ffmpeg;
    return ffmpeg;
  })();

  try {
    return await loadingPromise;
  } catch (err) {
    loadingPromise = null;
    throw new Error('변환 엔진을 불러오지 못했습니다. 네트워크 상태를 확인하거나 MP4로 저장하세요.');
  }
}

/**
 * MP4 Blob을 브라우저 내에서 무음 반복 GIF 또는 WebP(30fps)로 변환합니다.
 */
export async function convertMp4ToAnimated(mp4Blob, fmt, { onStatus, onProgress } = {}) {
  const ffmpeg = await getFFmpeg(onStatus);

  const progressHandler = ({ progress }) => {
    if (typeof progress === 'number' && Number.isFinite(progress)) {
      const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
      onProgress?.(pct);
    }
  };

  ffmpeg.on('progress', progressHandler);

  const inputName = 'input.mp4';
  const outputName = `output.${fmt}`;

  try {
    onStatus?.(`${fmt.toUpperCase()} 파일로 변환하고 있습니다. 이 탭을 열어 두세요…`);
    const inputBytes = new Uint8Array(await mp4Blob.arrayBuffer());
    await ffmpeg.writeFile(inputName, inputBytes);

    let args;
    if (fmt === 'gif') {
      // 팔레트 생성 후 고화질 GIF 변환
      args = [
        '-i',
        inputName,
        '-an',
        '-vf',
        'fps=30,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse',
        '-loop',
        '0',
        outputName,
      ];
    } else if (fmt === 'webp') {
      args = [
        '-i',
        inputName,
        '-an',
        '-vf',
        'fps=30',
        '-c:v',
        'libwebp',
        '-lossless',
        '0',
        '-quality',
        '82',
        '-loop',
        '0',
        outputName,
      ];
    } else {
      throw new Error('지원하지 않는 변환 형식입니다.');
    }

    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error('영상을 변환할 수 없습니다. 너무 긴 영상이면 MP4로 저장하세요.');
    }

    const data = await ffmpeg.readFile(outputName);
    return new Blob([data.buffer], { type: `image/${fmt}` });
  } finally {
    ffmpeg.off('progress', progressHandler);
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}
