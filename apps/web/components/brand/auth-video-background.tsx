'use client';
import { useEffect, useRef, useState } from 'react';

const POSTER = '/media/auth-poster.webp';

/**
 * Vídeo institucional de fundo (login e registo): sem som, em ciclo, sem controlos, `object-fit: cover`.
 * Recurso ao poster estático quando: o utilizador prefere movimento reduzido, a ligação é lenta ou em modo
 * poupança de dados, o dispositivo tem pouca memória, o autoplay é bloqueado ou o vídeo falha a carregar.
 * O vídeo é um ficheiro estático em /public/media (nunca entra no bundle JavaScript).
 */
export function AuthVideoBackground() {
  const ref = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<'pending' | 'video' | 'poster'>('pending');
  const [src, setSrc] = useState<{ mp4: string; webm?: string } | null>(null);

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const nav = navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
      deviceMemory?: number;
    };
    const slow = nav.connection?.saveData || /(^|-)2g$/.test(nav.connection?.effectiveType ?? '');
    const lowMem = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 1;
    if (reduce || slow || lowMem) {
      setMode('poster');
      return;
    }
    const small = window.matchMedia?.('(max-width: 767px)').matches;
    setSrc(
      small
        ? { mp4: '/media/auth-background-mobile.mp4' }
        : { mp4: '/media/auth-background.mp4', webm: '/media/auth-background.webm' },
    );
    setMode('video');
  }, []);

  useEffect(() => {
    const v = ref.current;
    if (mode !== 'video' || !v || !src) return;
    v.muted = true; // necessário para autoplay em iOS/Chrome
    v.play()?.catch(() => setMode('poster'));
  }, [mode, src]);

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
      {/* Poster sempre presente por baixo: aparece de imediato e serve de recurso. */}
      <img src={POSTER} alt="" className="absolute inset-0 h-full w-full object-cover" fetchPriority="high" />
      {mode === 'video' && src && (
        <video
          ref={ref}
          data-testid="auth-video"
          className="absolute inset-0 h-full w-full object-cover"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          poster={POSTER}
          disablePictureInPicture
          controls={false}
          tabIndex={-1}
          onError={() => setMode('poster')}
        >
          {src.webm && <source src={src.webm} type="video/webm" />}
          <source src={src.mp4} type="video/mp4" onError={() => setMode('poster')} />
        </video>
      )}
      {/* Sobreposição azul derivada do azul principal e do azul escuro para contraste e legibilidade. */}
      <div className="auth-overlay absolute inset-0" data-testid="auth-overlay" data-mode={mode} />
    </div>
  );
}
