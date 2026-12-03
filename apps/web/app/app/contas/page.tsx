'use client';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Link2, Unplug } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  LoadingBlock,
  PageHeader,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { INTEGRATION_LABEL } from '@/lib/labels';
import { formatDateTime } from '@/lib/utils';

const ASSET: Record<string, string> = {
  FB_PAGE: 'Página do Facebook',
  IG_ACCOUNT: 'Instagram profissional',
  WA_NUMBER: 'WhatsApp Business',
};
const ERR: Record<string, string> = {
  estado_invalido: 'Pedido de ligação inválido ou expirado. Tente novamente.',
  sessao_diferente: 'A ligação foi iniciada noutra sessão.',
  autorizacao_recusada: 'A autorização foi cancelada.',
  troca_codigo: 'Não foi possível concluir a ligação com a Meta.',
  configuracao: 'Configuração do servidor incompleta.',
  ja_existe_ligacao:
    'Esta empresa já tem uma conta Facebook ligada. Para usar outra conta, desligue primeiro a actual (nada é apagado).',
};

function Inner() {
  const params = useSearchParams();
  const { data, error, loading, reload } = useApi<any[]>('/integrations');
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const connect = async (p: string) => {
    setBusy(p);
    try {
      const r = await api.post(`/integrations/${p.toLowerCase()}/connect`);
      if (r.redirectUrl) window.location.href = r.redirectUrl;
      else {
        setToast(r.message);
        reload();
      }
    } catch (e) {
      setToast(e instanceof ApiError ? e.message : 'Erro');
    } finally {
      setBusy(null);
    }
  };
  const disconnect = async (p: string) => {
    setBusy(p);
    try {
      await api.post(`/integrations/${p.toLowerCase()}/disconnect`);
      setToast('Ligação removida.');
      reload();
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <PageHeader
        title="Vincular contas"
        description="Autorize os activos do seu negócio. Nunca pedimos a palavra-passe das redes sociais."
      />
      {params.get('ligado') && (
        <Alert tone="success" className="mb-4">
          Ligação concluída.
        </Alert>
      )}
      {params.get('erro') && (
        <Alert tone="error" className="mb-4">
          {ERR[params.get('erro')!] ?? 'Erro na ligação.'}
        </Alert>
      )}
      <Alert tone="info" className="mb-6">
        Uma autorização por plataforma para esta empresa; dentro dela pode ter várias Páginas e escolhe qual
        usar em cada campanha. A publicidade é paga a partir de contas publicitárias geridas pela Puro
        Marketing. Aqui autoriza apenas os seus activos: Página, Instagram e WhatsApp.
      </Alert>
      <div className="grid gap-4 md:grid-cols-2">
        {data!.map((p) => {
          const st = INTEGRATION_LABEL[p.integrationStatus];
          return (
            <Card key={p.provider}>
              <CardHeader
                title={p.displayName}
                action={<Badge tone={st?.tone ?? 'gray'}>{st?.label ?? p.integrationStatus}</Badge>}
              />
              <CardBody className="space-y-3 text-sm">
                {p.connection && p.connection.status === 'CONNECTED' ? (
                  <>
                    <p>
                      Ligado como <b>{p.connection.displayName}</b> · verificado{' '}
                      {formatDateTime(p.connection.lastVerifiedAt)}
                    </p>
                    {!!p.connection.missingPermissions?.length && (
                      <Alert tone="warning">
                        Permissões em falta: {p.connection.missingPermissions.join(', ')}
                      </Alert>
                    )}
                    <ul className="space-y-1">
                      {p.connection.assets.map((a: any) => (
                        <li
                          key={a.id}
                          className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2"
                        >
                          <span>
                            {ASSET[a.type] ?? a.type}: <b>{a.name}</b>
                          </span>
                          <Badge tone={a.status === 'AUTHORIZED' ? 'green' : 'red'}>
                            {a.status === 'AUTHORIZED' ? 'Autorizado' : 'Revogado'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busy === p.provider}
                        onClick={() => connect(p.provider)}
                      >
                        Reconectar
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => disconnect(p.provider)}>
                        <Unplug className="h-4 w-4" /> Desconectar
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-slate-600">{p.available ? 'Ainda não ligado.' : p.reason}</p>
                    {p.available && p.reason && <p className="text-xs text-slate-500">{p.reason}</p>}
                    <Button
                      size="sm"
                      disabled={!p.available}
                      loading={busy === p.provider}
                      onClick={() => connect(p.provider)}
                    >
                      <Link2 className="h-4 w-4" /> {p.available ? 'Ligar' : 'Indisponível'}
                    </Button>
                  </>
                )}
              </CardBody>
            </Card>
          );
        })}
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );
}
export default function Contas() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
