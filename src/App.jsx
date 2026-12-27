import { useEffect, useRef, useState } from 'react';
import {
  fetchMediaBlob,
  fetchPostMedia,
  hasWorkerConfigured,
  parsePostUrl,
} from './lib/api.js';
import { mergePhotosToPng } from './lib/panorama.js';
import { convertMp4ToAnimated } from './lib/videoConverter.js';

export default function App() {
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ text: '', isError: false });
  const [progress, setProgress] = useState(null);

  const [postInfo, setPostInfo] = useState(null);
  const [selectedClip, setSelectedClip] = useState(0);
  const [format, setFormat] = useState('mp4');
  const [result, setResult] = useState(null);

  const resultSectionRef = useRef(null);
  const inputRef = useRef(null);
  const workerConfigured = hasWorkerConfigured();

  const clearResult = () => {
    setResult((prev) => {
      if (prev?.fileUrl) URL.revokeObjectURL(prev.fileUrl);
      return null;
    });
    setProgress(null);
  };

  useEffect(() => {
    return () => {
      if (result?.fileUrl) URL.revokeObjectURL(result.fileUrl);
    };
  }, [result]);

  const handleLookup = async (targetInput) => {
    const queryUrl = typeof targetInput === 'string' ? targetInput : urlInput;
    clearResult();
    setPostInfo(null);
    setSelectedClip(0);
    setBusy(true);

    try {
      const { id, token } = parsePostUrl(queryUrl);
      setStatus({ text: '불러오는 중…', isError: false });
      const data = await fetchPostMedia(id, token);
      const photos = data.photos || [];
      const clips = data.clips || [];

      setPostInfo({ id, token, photos, clips });
      if (clips.length > 0 || photos.length >= 2) {
        setStatus({ text: '', isError: false });
      } else {
        setStatus({ text: '동영상이나 병합할 분할 이미지(2장 이상)가 없습니다.', isError: true });
      }
    } catch (err) {
      setStatus({ text: err.message || '불러오지 못했습니다.', isError: true });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const shared = new URLSearchParams(window.location.search).get('url');
    if (shared) {
      setUrlInput(shared);
      handleLookup(shared);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finalizeResult = (blob, fmt, fileName, poster = null) => {
    const mimeType = fmt === 'mp4' ? 'video/mp4' : `image/${fmt}`;
    const mediaFile = new File([blob], fileName, { type: mimeType });
    const fileUrl = URL.createObjectURL(mediaFile);
    const canShare = Boolean(navigator.share && navigator.canShare?.({ files: [mediaFile] }));

    setResult({ fileUrl, fileName, mediaFile, fmt, poster, canShare });
    setStatus({ text: '', isError: false });
    setProgress(null);

    setTimeout(() => {
      resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleMergePhotos = async () => {
    if (!postInfo) return;
    clearResult();
    setBusy(true);

    try {
      setStatus({ text: '이미지 병합 중…', isError: false });
      const pngBlob = await mergePhotosToPng(postInfo.photos);
      finalizeResult(pngBlob, 'png', `x-${postInfo.id}-panorama.png`);
    } catch (err) {
      setStatus({ text: err.message || '병합에 실패했습니다.', isError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveVideo = async () => {
    const clip = postInfo?.clips?.[selectedClip];
    if (!clip) return;

    clearResult();
    setBusy(true);

    try {
      setStatus({ text: '영상 다운로드 중…', isError: false });
      setProgress(0);

      const mp4Blob = await fetchMediaBlob(clip.url, (pct) => setProgress(pct));
      let outputBlob = mp4Blob;

      if (format !== 'mp4') {
        setProgress(0);
        outputBlob = await convertMp4ToAnimated(mp4Blob, format, {
          onStatus: () => setStatus({ text: `${format.toUpperCase()} 변환 중…`, isError: false }),
          onProgress: (pct) => setProgress(pct),
        });
      }

      finalizeResult(outputBlob, format, `x-${postInfo.id}-${selectedClip + 1}.${format}`, clip.poster);
    } catch (err) {
      setStatus({ text: err.message || '처리에 실패했습니다.', isError: true });
      setProgress(null);
    } finally {
      setBusy(false);
    }
  };

  const handleShare = async () => {
    if (!result?.mediaFile) return;
    try {
      await navigator.share({ files: [result.mediaFile] });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setStatus({ text: '공유 시트를 열지 못했습니다.', isError: true });
      }
    }
  };

  const handlePasteFromClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      setStatus({ text: '클립보드 읽기를 지원하지 않는 브라우저입니다.', isError: true });
      inputRef.current?.focus();
      return;
    }

    try {
      const text = (await navigator.clipboard.readText()).trim();
      setUrlInput(text);
      setStatus({ text: text ? '' : '클립보드가 비어 있습니다.', isError: !text });
      if (!text) inputRef.current?.focus();
    } catch {
      setStatus({ text: '클립보드 권한을 허용해 주세요.', isError: true });
      inputRef.current?.focus();
    }
  };

  const currentClip = postInfo?.clips?.[selectedClip] || null;

  return (
    <main>
      <h1 className="app-title">X 미디어</h1>

      {/* 1. 링크 입력 */}
      <section className="card">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleLookup();
          }}
        >
          <div className="input-row">
            <button
              type="button"
              className="btn btn-tinted btn-icon"
              onClick={handlePasteFromClipboard}
              disabled={busy}
              title="클립보드 붙여넣기"
              aria-label="클립보드에서 붙여넣기"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 4h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" />
                <path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
              </svg>
            </button>

            <div className="input-wrapper">
              <input
                ref={inputRef}
                id="url"
                type="url"
                inputMode="url"
                aria-label="X 게시물 링크"
                placeholder="https://x.com/…/status/…"
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck="false"
                value={urlInput}
                disabled={busy}
                onChange={(e) => setUrlInput(e.target.value)}
              />
              {urlInput && !busy && (
                <button
                  type="button"
                  className="clear-btn"
                  aria-label="지우기"
                  onClick={() => {
                    setUrlInput('');
                    inputRef.current?.focus();
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm4.3 12.89a.996.996 0 1 1-1.41 1.41L12 13.41 9.11 16.3a.996.996 0 1 1-1.41-1.41L10.59 12 7.7 9.11A.996.996 0 1 1 9.11 7.7L12 10.59l2.89-2.89a.996.996 0 1 1 1.41 1.41L13.41 12l2.89 2.89z" />
                  </svg>
                </button>
              )}
            </div>

            <button type="submit" className="btn btn-primary" disabled={busy}>
              조회
            </button>
          </div>
        </form>

        {(status.text || progress !== null) && (
          <div className="status-bar">
            <div className="status-row">
              <p className={`status-text ${status.isError ? 'error' : ''}`} role="status" aria-live="polite">
                {status.text}
              </p>
              {progress !== null && <span className="status-pct">{progress}%</span>}
            </div>
            {progress !== null && (
              <div className="progress-track" aria-hidden="true">
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. 동영상 */}
      {postInfo && postInfo.clips.length > 0 && (
        <section className="card">
          {currentClip?.poster && (
            <div className="media-stage">
              <img className="poster" src={currentClip.poster} alt="동영상 썸네일" />
            </div>
          )}

          {postInfo.clips.length >= 2 && (
            <div className="select-wrapper">
              <select
                aria-label="동영상 선택"
                value={selectedClip}
                disabled={busy}
                onChange={(e) => {
                  clearResult();
                  setSelectedClip(Number(e.target.value));
                }}
              >
                {postInfo.clips.map((_, i) => (
                  <option key={i} value={i}>
                    동영상 {i + 1}
                  </option>
                ))}
              </select>
              <svg className="select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </div>
          )}

          {workerConfigured ? (
            <div className="video-controls">
              <div className="segmented-control" role="radiogroup" aria-label="포맷">
                {['mp4', 'gif', 'webp'].map((fmt) => (
                  <label key={fmt} className="segment-item">
                    <input
                      type="radio"
                      name="fmt"
                      value={fmt}
                      disabled={busy}
                      checked={format === fmt}
                      onChange={() => {
                        clearResult();
                        setFormat(fmt);
                      }}
                    />
                    <span className="segment-label">{fmt.toUpperCase()}</span>
                  </label>
                ))}
              </div>
              <button type="button" className="btn btn-primary" onClick={handleSaveVideo} disabled={busy}>
                변환
              </button>
            </div>
          ) : (
            currentClip?.url && (
              <a className="btn btn-tinted btn-full" href={currentClip.url} target="_blank" rel="noreferrer">
                MP4 열기
              </a>
            )
          )}
        </section>
      )}

      {/* 3. 분할 사진 병합 */}
      {postInfo && postInfo.photos.length >= 2 && (
        <section className="card">
          <div className="strip">
            {postInfo.photos.map((src, i) => (
              <img key={src} src={src} alt={`사진 ${i + 1}`} />
            ))}
          </div>
          <button type="button" className="btn btn-primary btn-full" onClick={handleMergePhotos} disabled={busy}>
            PNG 병합
          </button>
        </section>
      )}

      {/* 4. 결과 */}
      {result && (
        <section ref={resultSectionRef} className="card">
          <div className="media-stage preview">
            {result.fmt === 'mp4' ? (
              <video
                src={result.fileUrl}
                poster={result.poster || undefined}
                controls
                playsInline
                preload="metadata"
              />
            ) : (
              <img src={result.fileUrl} alt="결과 미리보기" />
            )}
          </div>
          <div className="actions">
            {result.canShare && (
              <button type="button" className="btn btn-primary" onClick={handleShare} disabled={busy}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3v12m0-12 4 4m-4-4-4 4" />
                  <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
                </svg>
                공유
              </button>
            )}
            <a
              className={`btn ${result.canShare ? 'btn-tinted' : 'btn-primary'}`}
              href={result.fileUrl}
              download={result.fileName}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
                <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
              </svg>
              다운로드
            </a>
          </div>
        </section>
      )}
    </main>
  );
}
