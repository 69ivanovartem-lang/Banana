import { useState, useEffect } from 'react';

// Модалка просмотра файла прямо из облака — без скачивания.
// src должен вести на /preview-эндпоинт с ?token=... (браузер не шлёт
// Authorization-заголовок для <img>/<video>, поэтому токен в URL).
export default function PreviewModal({ file, src, onClose }) {
  const [text, setText] = useState(null);
  const [textErr, setTextErr] = useState(false);

  const isCode = file.fileType === 'code' || /\.(txt|md|log|csv|ya?ml|ini|env|xml|srt)$/i.test(file.name);
  const isImage = file.fileType === 'image';
  const isVideo = file.fileType === 'video';
  const isAudio = file.fileType === 'audio';
  const isPdf = file.contentType === 'application/pdf' || /\.pdf$/i.test(file.name);

  // Для текста/кода подтягиваем содержимое через fetch и показываем в <pre>
  useEffect(() => {
    if (!isCode) return;
    let cancel = false;
    fetch(src)
      .then((r) => { if (!r.ok) throw new Error(); return r.text(); })
      .then((t) => { if (!cancel) setText(t.length > 500000 ? t.slice(0, 500000) + '\n\n… файл обрезан в превью' : t); })
      .catch(() => { if (!cancel) setTextErr(true); });
    return () => { cancel = true; };
  }, [src, isCode]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function renderBody() {
    if (isImage) return <img className="pv-media" src={src} alt={file.name} />;
    if (isVideo) return <video className="pv-media" src={src} controls autoPlay playsInline />;
    if (isAudio) return <audio className="pv-audio" src={src} controls autoPlay />;
    if (isPdf) return <iframe className="pv-frame" src={src} title={file.name} />;
    if (isCode) {
      if (textErr) return <div className="pv-note">Не удалось загрузить содержимое 😕</div>;
      if (text === null) return <div className="pv-note">Загрузка…</div>;
      return <pre className="pv-code">{text}</pre>;
    }
    return (
      <div className="pv-note">
        Для этого типа предпросмотр недоступен.
        <a className="pv-open" href={src} target="_blank" rel="noreferrer">Открыть в новой вкладке ↗</a>
      </div>
    );
  }

  return (
    <div className="pv-overlay" onClick={onClose}>
      <div className="pv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pv-head">
          <span className="pv-title">{file.name}</span>
          <button className="icon-btn" onClick={onClose} title="Закрыть (Esc)">✕</button>
        </div>
        <div className="pv-body">{renderBody()}</div>
      </div>
    </div>
  );
}
