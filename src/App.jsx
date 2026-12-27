import { useEffect, useRef, useState } from 'react';
import {
  fetchMediaBlob,
  fetchPostMedia,
  hasWorkerConfigured,
  parsePostUrl,
} from './lib/api.js';
import { mergePhotosToPng } from './lib/panorama.js';
import { convertMp4ToAnimated } from './lib/videoConverter.js';

const FORMAT_NOTES = {
  mp4: '원본 해상도와 오디오를 유지한 가장 높은 화질의 MP4 비디오로 저장합니다.',
  gif: '기기 브라우저에서 초당 30프레임의 무음 반복 애니메이션 GIF로 변환합니다.',
  webp: '기기 브라우저에서 용량이 가볍고 선명한 초당 30프레임 반복 WebP로 변환합니다.',
};

export default function App() {
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState(null);

  const [postInfo, setPostInfo] = useState(null);
  const [selectedClip, setSelectedClip] = useState(0);
  const [format, setFormat] = useState('mp4');

  const [result, setResult] = useState(null);
  const [shareNote, setShareNote] = useState('');

  const resultSectionRef = useRef(null);
  const inputRef = useRef(null);
  const workerConfigured = hasWorkerConfigured();

  const clearResult = () => {
    setResult((prev) => {
      if (prev?.fileUrl) {
        URL.revokeObjectURL(prev.fileUrl);
      }
      return null;
    });
    setShareNote('');
    setProgress(null);
  };

  useEffect(() => {
    return () => {
      if (result?.fileUrl) {
        URL.revokeObjectURL(result.fileUrl);
      }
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
      setStatus('게시물에서 미디어를 확인하고 있습니다…');
      const data = await fetchPostMedia(id, token);
      const photos = data.photos || [];
      const clips = data.clips || [];

      setPostInfo({ id, token, photos, clips });
      if (clips.length > 0 || photos.length >= 2) {
        setStatus('저장할 미디어와 형식을 선택하세요.');
      } else if (photos.length === 1) {
        setStatus('단일 사진 게시물입니다. 분할 이미지 병합은 2장 이상부터 지원됩니다.');
      } else {
        setStatus('저장 가능한 동영상이나 병합할 사진(2장 이상)이 없습니다.');
      }
    } catch (err) {
      setStatus(err.message || '요청에 실패했습니다. 잠시 후 다시 시도하세요.');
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
    setShareNote(
      canShare
        ? `공유 시트에서 ‘${fmt === 'mp4' ? '비디오 저장' : '이미지 저장'}’을 선택해 사진 앱에 바로 보관할 수 있습니다.`
        : '아래 다운로드 버튼을 눌러 기기에 파일을 저장하세요.'
    );
    setStatus('미리보기가 준비되었습니다.');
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
      setStatus('원본 해상도 이미지를 불러와 한 장으로 병합하고 있습니다…');
      const pngBlob = await mergePhotosToPng(postInfo.photos);
      const fileName = `x-${postInfo.id}-panorama.png`;
      finalizeResult(pngBlob, 'png', fileName);
    } catch (err) {
      setStatus(err.message || '사진 병합 중 오류가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveVideo = async () => {
    if (!postInfo) return;
    const clip = postInfo.clips[selectedClip];
    if (!clip) {
      setStatus('저장할 영상을 찾을 수 없습니다.');
      return;
    }

    clearResult();
    setBusy(true);

    try {
      setStatus('원본 영상을 가져오고 있습니다…');
      setProgress(0);

      const mp4Blob = await fetchMediaBlob(clip.url, (pct) => setProgress(pct));
      let outputBlob = mp4Blob;

      if (format !== 'mp4') {
        setProgress(0);
        outputBlob = await convertMp4ToAnimated(mp4Blob, format, {
          onStatus: (msg) => setStatus(msg),
          onProgress: (pct) => setProgress(pct),
        });
      }

      const fileName = `x-${postInfo.id}-${selectedClip + 1}.${format}`;
      finalizeResult(outputBlob, format, fileName, clip.poster);
    } catch (err) {
      setStatus(err.message || '영상을 처리하지 못했습니다.');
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
        setShareNote('공유 시트를 열지 못했습니다. 파일 다운로드를 이용해 주세요.');
      }
    }
  };

  const handlePasteFromClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      setStatus('이 브라우저에서는 클립보드 읽기를 지원하지 않습니다. 직접 붙여넣어 주세요.');
      inputRef.current?.focus();
      return;
    }

    try {
      const text = (await navigator.clipboard.readText()).trim();
      setUrlInput(text);
      if (!text) {
        setStatus('클립보드에 복사된 텍스트가 없습니다.');
        inputRef.current?.focus();
      } else {
        setStatus('클립보드에서 링크를 붙여넣었습니다.');
      }
    } catch {
      setStatus('클립보드 접근이 거부되었습니다. 브라우저 권한을 허용하거나 직접 붙여넣어 주세요.');
      inputRef.current?.focus();
    }
  };

  const currentClip = postInfo?.clips?.[selectedClip] || null;

  return (
    <>
      <header className="nav-bar">
        <div className="nav-inner">
          <span className="app-glyph" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path d="M9 4v16M15 4v16" />
            </svg>
          </span>
          <span className="nav-title">미디어 저장소</span>
        </div>
      </header>

      <main>
        <div className="hero">
          <h1>X 미디어 저장</h1>
          <p className="subtitle">
            공개 게시물의 동영상을 변환하거나 분할된 이미지를 원본 화질의 한 장으로 이어 붙입니다.
          </p>
        </div>

        {/* 링크 조회 카드 */}
        <section className="card">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleLookup();
            }}
          >
            <div className="field-header">
              <label className="field-label" htmlFor="url">
                게시물 링크
              </label>
              <button
                type="button"
                className="paste-btn"
                onClick={handlePasteFromClipboard}
                disabled={busy}
              >
                {/* SF Symbols doc.on.clipboard style icon */}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 4h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" />
                  <path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
                </svg>
                클립보드에서 가져오기
              </button>
            </div>
            <div className="input-group">
              <div className="input-wrapper">
                <svg className="input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
                <input
                  ref={inputRef}
                  id="url"
                  type="url"
                  inputMode="url"
                  placeholder="https://x.com/username/status/…"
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
                    aria-label="입력 지우기"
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
                불러오기
              </button>
            </div>
          </form>

          {(status || progress !== null) && (
            <>
              <div className="status-row">
                <p className="status-text" role="status" aria-live="polite">
                  {status}
                </p>
                {progress !== null && <span className="status-pct">{progress}%</span>}
              </div>
              {progress !== null && (
                <div className="progress-track" aria-hidden="true">
                  <div className="progress-fill" style={{ width: `${progress}%` }} />
                </div>
              )}
            </>
          )}
        </section>

        {/* 동영상 저장 카드 */}
        {postInfo && postInfo.clips.length > 0 && (
          <section className="card">
            <div className="section-header">
              <h2>동영상</h2>
              <span className="badge">{postInfo.clips.length}개 항목</span>
            </div>

            {!workerConfigured && (
              <p className="worker-warning">
                Worker 프록시(<code>VITE_WORKER_URL</code>)가 설정되지 않아 변환 대신 원본 스트림 열기만 제공됩니다.
              </p>
            )}

            {currentClip?.poster && (
              <div className="media-stage">
                <img className="poster" src={currentClip.poster} alt="선택한 동영상 썸네일" />
              </div>
            )}

            {postInfo.clips.length >= 2 && (
              <div className="select-wrapper">
                <select
                  aria-label="저장할 동영상 선택"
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
              <>
                <div className="control-block">
                  <div className="field-header">
                    <span className="field-label">포맷</span>
                  </div>
                  <div className="segmented-control" role="radiogroup" aria-label="파일 형식">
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
                </div>
                <p className="footnote">{FORMAT_NOTES[format]}</p>
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  onClick={handleSaveVideo}
                  disabled={busy}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
                    <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                  </svg>
                  {format === 'mp4' ? 'MP4 비디오 준비' : `${format.toUpperCase()}로 변환하기`}
                </button>
              </>
            ) : (
              currentClip?.url && (
                <a
                  className="btn btn-tinted btn-full"
                  href={currentClip.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  원본 MP4 새 탭에서 열기
                </a>
              )
            )}
          </section>
        )}

        {/* 분할 그림 합치기 카드 */}
        {postInfo && postInfo.photos.length >= 2 && (
          <section className="card">
            <div className="section-header">
              <h2>분할 이미지 병합</h2>
              <span className="badge">{postInfo.photos.length}장</span>
            </div>
            <div className="strip">
              {postInfo.photos.map((src, i) => (
                <img key={src} src={src} alt={`분할 이미지 ${i + 1}`} />
              ))}
            </div>
            <p className="footnote">게시된 순서대로 왼쪽부터 상단 기준으로 정밀하게 이어 붙입니다.</p>
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={handleMergePhotos}
              disabled={busy}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2.5" />
                <path d="M12 5v14" />
              </svg>
              한 장의 PNG로 병합
            </button>
          </section>
        )}

        {/* 결과 미리보기 및 공유/다운로드 카드 */}
        {result && (
          <section ref={resultSectionRef} className="card">
            <div className="section-header">
              <h2>미리보기</h2>
              <span className="badge">{result.fmt.toUpperCase()}</span>
            </div>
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
                <img src={result.fileUrl} alt="완성된 미디어 미리보기" />
              )}
            </div>
            <p className="footnote" role="status">
              {shareNote}
            </p>
            <div className="actions">
              {result.canShare && (
                <button type="button" className="btn btn-primary" onClick={handleShare} disabled={busy}>
                  {/* SF Symbols square.and.arrow.up style icon */}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3v12m0-12 4 4m-4-4-4 4" />
                    <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
                  </svg>
                  공유하기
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
                {result.fmt.toUpperCase()} 파일 다운로드
              </a>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
