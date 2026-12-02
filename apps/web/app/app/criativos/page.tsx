'use client';
import { useState } from 'react';
import { FolderOpen, Trash2, Upload } from 'lucide-react';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDate } from '@/lib/utils';

export default function Criativos() {
  const { data, error, loading, reload } = useApi<any[]>('/creatives');
  const [uploading, setUploading] = useState(false);
  const [category, setCategory] = useState('');
  const [msg, setMsg] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [del, setDel] = useState<any>(null);
  const upload = async (f: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set('file', f);
      fd.set('name', f.name);
      if (category) fd.set('category', category);
      await api.upload('/creatives', fd);
      setMsg({ m: 'Criativo carregado.', t: 'success' });
      reload();
    } catch (e) {
      setMsg({ m: e instanceof ApiError ? e.message : 'Falha no upload', t: 'error' });
    } finally {
      setUploading(false);
    }
  };
  return (
    <>
      <PageHeader
        title="Biblioteca de criativos"
        description="Imagens JPG/PNG/WEBP (mín. 500×500) e vídeos MP4/MOV. Ficheiros privados da sua organização."
        actions={
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
            <Upload className="h-4 w-4" /> {uploading ? 'A carregar…' : 'Carregar'}
            <input
              type="file"
              className="sr-only"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
              aria-label="Carregar criativo"
            />
          </label>
        }
      />
      <div className="mb-4 max-w-xs">
        <Input
          aria-label="Categoria para próximos uploads"
          placeholder="Categoria (opcional)"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
      </div>
      <Card>
        {loading ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : !data!.length ? (
          <EmptyState
            icon={FolderOpen}
            title="Sem criativos"
            description="Carregue imagens ou vídeos para reutilizar nas campanhas."
          />
        ) : (
          <ul className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 lg:grid-cols-5">
            {data!.map((c) => (
              <li key={c.id} className="overflow-hidden rounded-lg border">
                <button
                  className="block aspect-square w-full bg-slate-100"
                  onClick={() => setPreview(c)}
                  aria-label={`Pré-visualizar ${c.name}`}
                >
                  {c.type === 'IMAGE' ? (
                    <img src={c.url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center text-sm text-slate-500">
                      Vídeo
                    </span>
                  )}
                </button>
                <div className="flex items-center justify-between gap-1 p-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{c.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {c.category ?? 'Sem categoria'} · {formatDate(c.createdAt)}
                    </p>
                  </div>
                  <button
                    onClick={() => setDel(c)}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    aria-label={`Eliminar ${c.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview?.name ?? ''}>
        {preview &&
          (preview.type === 'IMAGE' ? (
            <img src={preview.url} alt={preview.name} className="w-full rounded" />
          ) : (
            <video src={preview.url} controls className="w-full rounded" />
          ))}
        {preview?.width && (
          <p className="mt-2 text-xs text-slate-500">
            {preview.width}×{preview.height}px
          </p>
        )}
      </Modal>
      <Modal
        open={!!del}
        onClose={() => setDel(null)}
        title="Eliminar criativo?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDel(null)}>
              Voltar
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                const r = await api.del(`/creatives/${del.id}`);
                setDel(null);
                setMsg({
                  m: r.retainedForAudit
                    ? 'Removido da biblioteca (mantido para auditoria por estar em campanhas).'
                    : 'Criativo eliminado.',
                  t: 'success',
                });
                reload();
              }}
            >
              Eliminar
            </Button>
          </>
        }
      >
        <Alert tone="info">
          Se o criativo estiver usado em campanhas, é retirado da biblioteca mas preservado para
          rastreabilidade.
        </Alert>
      </Modal>
      <Toast message={msg?.m ?? null} tone={msg?.t} onClose={() => setMsg(null)} />
    </>
  );
}
