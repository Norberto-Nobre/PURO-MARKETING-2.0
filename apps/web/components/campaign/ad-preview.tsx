'use client';
import { ImageIcon, MessageCircle, ThumbsUp } from 'lucide-react';

const CTA_LABEL: Record<string, string> = {
  WHATSAPP_MESSAGE: 'Enviar mensagem',
  MESSAGE_PAGE: 'Enviar mensagem',
  LEARN_MORE: 'Saber mais',
  SHOP_NOW: 'Comprar agora',
  SIGN_UP: 'Registar-se',
  CONTACT_US: 'Contacte-nos',
  BOOK_NOW: 'Reservar',
  INSTALL_MOBILE_APP: 'Instalar',
};
export const CTA_OPTIONS = Object.entries(CTA_LABEL).map(([value, label]) => ({ value, label }));

/** Pré-visualização honesta e aproximada — a plataforma define a aparência final. */
export function AdPreview({
  pageName,
  text,
  headline,
  cta,
  mediaUrl,
  mediaType,
  placement,
}: {
  pageName: string;
  text?: string;
  headline?: string;
  cta?: string;
  mediaUrl?: string | null;
  mediaType?: string;
  placement: 'FACEBOOK' | 'INSTAGRAM';
}) {
  const truncated = text && text.length > 125 ? text.slice(0, 125) + '… Ver mais' : text;
  return (
    <figure
      className="mx-auto w-full max-w-sm overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card"
      aria-label={`Pré-visualização ${placement === 'FACEBOOK' ? 'Facebook' : 'Instagram'}`}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">
          {pageName.slice(0, 1)}
        </span>
        <div className="leading-tight">
          <p className="text-sm font-semibold">{pageName}</p>
          <p className="text-[11px] text-slate-500">Patrocinado</p>
        </div>
      </div>
      {placement === 'FACEBOOK' && truncated && (
        <p className="whitespace-pre-wrap px-3 pb-2 text-sm text-slate-800">{truncated}</p>
      )}
      <div className="flex aspect-square items-center justify-center bg-slate-100">
        {mediaUrl ? (
          mediaType === 'VIDEO' ? (
            <video src={mediaUrl} className="h-full w-full object-cover" muted controls />
          ) : (
            <img src={mediaUrl} alt="Criativo seleccionado" className="h-full w-full object-cover" />
          )
        ) : (
          <ImageIcon className="h-10 w-10 text-slate-300" aria-hidden />
        )}
      </div>
      <div className="flex items-center justify-between gap-2 bg-slate-50 px-3 py-2">
        <p className="min-w-0 truncate text-sm font-semibold">{headline || 'Título do anúncio'}</p>
        <span className="shrink-0 rounded-md bg-slate-200 px-3 py-1.5 text-xs font-semibold">
          {CTA_LABEL[cta ?? ''] ?? 'Saber mais'}
        </span>
      </div>
      {placement === 'INSTAGRAM' && truncated && (
        <p className="px-3 py-2 text-sm">
          <span className="font-semibold">{pageName.toLowerCase().replace(/\s/g, '')}</span> {truncated}
        </p>
      )}
      <div className="flex gap-4 border-t px-3 py-2 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <ThumbsUp className="h-3.5 w-3.5" /> Gosto
        </span>
        <span className="flex items-center gap-1">
          <MessageCircle className="h-3.5 w-3.5" /> Comentar
        </span>
      </div>
      <figcaption className="border-t bg-white px-3 py-2 text-[11px] text-slate-500">
        Pré-visualização aproximada. A aparência final é definida pela plataforma.
      </figcaption>
    </figure>
  );
}
