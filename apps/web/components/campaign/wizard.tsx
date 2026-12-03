'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  CheckCircle2,
  Clock,
  Link2,
  Loader2,
  MapPin,
  Megaphone,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  LoadingBlock,
  ErrorState,
  Select,
  Textarea,
  StatusBadge,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { cn, formatDate, formatKz, newIdempotencyKey } from '@/lib/utils';
import { DESTINATION_LABEL, OBJECTIVE_LABEL } from '@/lib/labels';
import { AdPreview, CTA_OPTIONS } from './ad-preview';

type Draft = Record<string, any>;

function addDays(d: string, n: number) {
  const t = new Date(d + 'T00:00:00Z').getTime() + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
function daysInclusive(a?: string, b?: string) {
  if (!a || !b || b < a) return 0;
  return (
    Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / 86400000) + 1
  );
}

export function CampaignWizard({ campaignId: initialId }: { campaignId?: string }) {
  const router = useRouter();
  const opts = useApi<any>('/campaigns/options');
  const creatives = useApi<any[]>('/creatives');
  const wallet = useApi<any>('/wallet');
  const existing = useApi<any>(initialId ? `/campaigns/${initialId}` : null);
  const [id, setId] = useState<string | undefined>(initialId);
  /** 'prep' = ecrã preparatório (plataforma e identidade comercial); depois exactamente dois passos. */
  const [step, setStep] = useState<'prep' | 1 | 2>('prep');
  const [d, setD] = useState<Draft>({});
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [quote, setQuote] = useState<any>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [terms, setTerms] = useState(false);
  const [uploading, setUploading] = useState(false);
  const idemKey = useRef(newIdempotencyKey('submit'));
  const pending = useRef<Draft>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialized = useRef(false);

  // Inicializa com defaults do perfil (tipo de negócio, WhatsApp, província) ou com o rascunho existente.
  useEffect(() => {
    if (initialized.current || !opts.data || (initialId && !existing.data)) return;
    initialized.current = true;
    const o = opts.data;
    const start = addDays(o.today, 1);
    const pages = (o.assets ?? []).filter((a: any) => a.type === 'FB_PAGE');
    const base: Draft = {
      name: 'Nova campanha',
      provider: 'META',
      pageAssetId: pages.length === 1 ? pages[0].id : undefined,
      objective: o.recommendedObjective,
      creativeSource: 'NEW',
      destination: o.recommendedObjective === 'MESSAGES' ? 'WHATSAPP' : undefined,
      whatsappNumber: o.profile?.whatsappNumber ?? '',
      destinationUrl: o.profile?.website ?? '',
      callToAction: o.recommendedObjective === 'MESSAGES' ? 'WHATSAPP_MESSAGE' : 'LEARN_MORE',
      startMode: 'AFTER_APPROVAL',
      startDate: start,
      endDate: addDays(start, 6),
      scheduleMode: 'AUTO',
      approvalDelayPolicy: 'KEEP_DURATION_WITH_CONFIRMATION',
      dailyMinor: Math.max(o.limits?.minDailyMinor ?? 100000, 150000),
    };
    const merged = existing.data ? { ...base, ...(existing.data.draft ?? {}) } : base;
    setD(merged);
    // Rascunho que já tem identidade escolhida (ainda autorizada) começa directamente no passo 1.
    const saved = existing.data?.draft?.pageAssetId;
    if (saved && pages.some((p: any) => p.id === saved)) setStep(1);
  }, [opts.data, existing.data, initialId]);

  // Guardar automático sequencial: cada gravação espera pela anterior (evita rascunhos duplicados e garante que o
  // envio usa o rascunho mais recente). O id fica numa ref para não depender do fecho do callback.
  const idRef = useRef<string | undefined>(initialId);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const latestDraft = useRef<Draft>({});
  latestDraft.current = d;
  const flush = useCallback((): Promise<void> => {
    saving.current = saving.current.then(async () => {
      const patch = pending.current;
      pending.current = {};
      if (!Object.keys(patch).length) return;
      setSaveState('saving');
      try {
        if (!idRef.current) {
          const r = await api.post<{ id: string }>('/campaigns', { ...latestDraft.current, ...patch });
          idRef.current = r.id;
          setId(r.id);
          window.history.replaceState(null, '', `/app/campanhas/${r.id}/editar`);
        } else await api.patch(`/campaigns/${idRef.current}`, patch);
        setSaveState('saved');
      } catch (e) {
        setSaveState('error');
        pending.current = { ...patch, ...pending.current }; // volta a tentar na próxima gravação
        if (e instanceof ApiError && e.code === 'NOT_EDITABLE') setSubmitErr(e.message);
      }
    });
    return saving.current;
  }, []);

  const update = useCallback(
    (patch: Draft) => {
      setD((prev) => ({ ...prev, ...patch }));
      pending.current = { ...pending.current, ...patch };
      setErrors((e) => {
        const n = { ...e };
        for (const k of Object.keys(patch)) delete n[k];
        return n;
      });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => flush(), 800);
    },
    [flush],
  );

  // Orçamento calculado no servidor (fonte de verdade), com debounce.
  useEffect(() => {
    if (!d.dailyMinor || !d.startDate || !d.endDate) return;
    const t = setTimeout(async () => {
      try {
        const q = await api.post('/campaigns/quote', {
          dailyMinor: d.dailyMinor,
          startDate: d.startDate,
          endDate: d.endDate,
        });
        setQuote({ ...q, forKey: `${d.dailyMinor}|${d.startDate}|${d.endDate}` });
        setQuoteErr(null);
      } catch (e) {
        setQuote(null);
        setQuoteErr(e instanceof ApiError ? e.message : 'Não foi possível calcular');
      }
    }, 350);
    return () => clearTimeout(t);
  }, [d.dailyMinor, d.startDate, d.endDate]);

  // O orçamento só é válido para os valores exactos que o geraram (evita pagar com um total desactualizado).
  const quoteFresh = !!quote && quote.forKey === `${d.dailyMinor}|${d.startDate}|${d.endDate}`;
  const meta = opts.data?.providers?.find((p: any) => p.provider === 'META');
  const objCap = meta?.objectives?.find((o: any) => o.objective === d.objective);
  const creative = creatives.data?.find((c) => c.id === d.creativeId);
  const format = d.creativeSource === 'EXISTING_POST' ? 'EXISTING_POST' : (creative?.type ?? 'IMAGE');
  const localDays = daysInclusive(d.startDate, d.endDate);
  const localMedia = (d.dailyMinor ?? 0) * localDays;
  const available = wallet.data?.availableMinor ?? 0;
  const due = quote ? Math.max(0, quote.totalMinor - available) : 0;
  const pages: any[] = (opts.data?.assets ?? []).filter((a: any) => a.type === 'FB_PAGE');
  const pageAsset = pages.find((a) => a.id === d.pageAssetId) ?? pages[0];
  const hasInstagram = (opts.data?.assets ?? []).some((a: any) => a.type === 'IG_ACCOUNT');
  const posts = useApi<any>(
    d.creativeSource === 'EXISTING_POST' && d.pageAssetId
      ? `/integrations/meta/posts?pageAssetId=${encodeURIComponent(d.pageAssetId)}`
      : null,
  );
  const selectedPost = posts.data?.items?.find((p: any) => p.id === d.existingPostId);

  useEffect(() => {
    if (d.format !== format && initialized.current && (d.creativeId || d.creativeSource === 'EXISTING_POST'))
      update({ format });
  }, [format, d.format, d.creativeId, d.creativeSource, update]);

  function validateStep1(): boolean {
    const e: Record<string, string> = {};
    if (!d.name || d.name.length < 2) e.name = 'Dê um nome à campanha';
    if (!d.objective) e.objective = 'Escolha o objectivo';
    if (d.creativeSource === 'NEW' && !d.creativeId) e.creativeId = 'Escolha ou carregue um criativo';
    if (d.creativeSource === 'EXISTING_POST' && !d.existingPostId)
      e.creativeId = 'Escolha uma publicação elegível';
    if (!d.primaryText?.trim()) e.primaryText = 'Escreva o texto do anúncio';
    if (!d.destination) e.destination = 'Escolha o destino';
    if (
      d.destination === 'WHATSAPP' &&
      !/^(\+?244[\s-]?)?9\d{2}[\s-]?\d{3}[\s-]?\d{3}$/.test(d.whatsappNumber ?? '')
    )
      e.whatsappNumber = 'Número WhatsApp angolano válido';
    if (d.destination === 'WEBSITE' && !/^https:\/\/.+\..+/.test(d.destinationUrl ?? ''))
      e.destinationUrl = 'Website com https://';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function startCampaign() {
    if (!d.pageAssetId) {
      setErrors({ pageAssetId: 'Escolha a Página que vai aparecer no anúncio' });
      return;
    }
    update({ provider: d.provider ?? 'META', pageAssetId: d.pageAssetId });
    setStep(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function goStep2() {
    if (!validateStep1()) return;
    await flush();
    setStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function uploadInline(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set('file', file);
      fd.set('name', file.name);
      const r = await api.upload<{ id: string }>('/creatives', fd);
      await creatives.reload();
      update({ creativeId: r.id });
    } catch (e) {
      setErrors((x) => ({ ...x, creativeId: e instanceof ApiError ? e.message : 'Falha no upload' }));
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    setSubmitErr(null);
    if (!terms) return setSubmitErr('Confirme os termos e o resumo.');
    if (!quote) return setSubmitErr(quoteErr ?? 'Orçamento indisponível.');
    if (!quoteFresh) return setSubmitErr('O orçamento está a ser actualizado. Aguarde um instante.');
    if (due > 0 && !d.paymentMethod)
      return setSubmitErr('Escolha o método de pagamento para o valor em falta.');
    if (
      due > 0 &&
      d.paymentMethod === 'GPO' &&
      !/^(\+?244[\s-]?)?9\d{8}$/.test((d.phoneNumber ?? '').replace(/\s/g, ''))
    )
      return setSubmitErr('Indique o número de telemóvel para o pagamento.');
    setSubmitting(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      await flush();
      if (saveState === 'error' || Object.keys(pending.current).length) await flush();
      if (Object.keys(pending.current).length)
        throw new ApiError(
          0,
          'SAVE_FAILED',
          'Não foi possível guardar o rascunho. Verifique a ligação e tente de novo.',
        );
      const r = await api.post(`/campaigns/${idRef.current}/submit`, {
        acceptTerms: true,
        expectedTotalMinor: quote.totalMinor,
        paymentMethod: due > 0 ? d.paymentMethod : undefined,
        phoneNumber: due > 0 ? d.phoneNumber : undefined,
        idempotencyKey: idemKey.current,
      });
      setResult(r);
      wallet.reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'QUOTE_CHANGED') idemKey.current = newIdempotencyKey('submit');
      setSubmitErr(
        e instanceof ApiError
          ? e.message +
              (e.details &&
              typeof e.details === 'object' &&
              !Array.isArray(e.details) &&
              !('totalMinor' in e.details)
                ? ' — ' +
                  Object.entries(e.details)
                    .map(([k, v]) => `${k}: ${(v as string[])?.[0] ?? ''}`)
                    .join('; ')
                : '')
          : 'Erro inesperado',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function refreshPayment() {
    if (!result?.payment?.id) return;
    const p = await api.post(`/payments/${result.payment.id}/refresh`);
    const c = await api.get(`/campaigns/${id}`);
    setResult((r: any) => ({ ...r, payment: p, status: c.status }));
  }

  const locked = !!existing.data && !['RASCUNHO', 'ALTERACOES_SOLICITADAS'].includes(existing.data.status);
  useEffect(() => {
    if (locked && initialId) router.replace(`/app/campanhas/${initialId}`);
  }, [locked, initialId, router]);

  if (opts.loading || (initialId && existing.loading)) return <LoadingBlock />;
  if (opts.error) return <ErrorState error={opts.error} onRetry={opts.reload} />;
  if (existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;
  if (!opts.data.businessType)
    return (
      <Alert tone="warning" title="Complete o perfil do negócio">
        Precisamos do tipo de negócio e da localização para preparar a divulgação.{' '}
        <Link href="/app/perfil" className="font-medium underline">
          Completar perfil
        </Link>
      </Alert>
    );
  if (existing.data && !['RASCUNHO', 'ALTERACOES_SOLICITADAS'].includes(existing.data.status))
    return (
      <Alert tone="info" title="Esta campanha já foi enviada">
        Alterações exigem nova revisão.{' '}
        <Link href={`/app/campanhas/${initialId}`} className="underline">
          Ver detalhe
        </Link>
      </Alert>
    );

  if (result) {
    const waiting = result.status === 'AGUARDANDO_PAGAMENTO';
    return (
      <Card>
        <CardBody className="space-y-4 py-8 text-center">
          {waiting ? (
            <Clock className="mx-auto h-12 w-12 text-amber-500" />
          ) : (
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
          )}
          <h2 className="text-xl font-semibold">{waiting ? 'Pagamento pendente' : 'Campanha enviada'}</h2>
          <div className="flex justify-center">
            <StatusBadge status={result.status} />
          </div>
          {waiting ? (
            <div className="mx-auto max-w-md space-y-3 text-sm text-slate-600">
              {result.payment?.reference ? (
                <Alert tone="info" title="Pague por referência">
                  Entidade <b>{result.payment.reference.entity}</b> · Referência{' '}
                  <b>{result.payment.reference.number}</b> · Montante{' '}
                  <b>{formatKz(result.payment.amountMinor)}</b>
                </Alert>
              ) : (
                <Alert tone="info">
                  Confirme o pagamento de <b>{formatKz(result.payment?.amountMinor)}</b> no seu telemóvel (
                  {result.payment?.phoneMasked}).
                </Alert>
              )}
              {result.payment?.environment !== 'production' && (
                <Badge tone="blue">Ambiente: {result.payment?.environment} — sem dinheiro real</Badge>
              )}
              <p>Nenhum anúncio é criado enquanto o pagamento não for confirmado pelo fornecedor.</p>
              <Button variant="secondary" onClick={refreshPayment}>
                Verificar pagamento
              </Button>
            </div>
          ) : (
            <p className="mx-auto max-w-md text-sm text-slate-600">
              O montante foi reservado. A equipa da Puro Marketing vai avaliar a campanha; depois a plataforma
              faz a sua própria análise antes da veiculação.
            </p>
          )}
          <div className="flex justify-center gap-2">
            <Button onClick={() => router.push(`/app/campanhas/${id}`)}>Ver campanha</Button>
            <Button variant="secondary" onClick={() => router.push('/app/campanhas')}>
              Minhas campanhas
            </Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  const objectives: any[] = meta?.objectives ?? [];
  const limits = opts.data.limits;
  const postSupported = !!objCap?.formats?.includes('EXISTING_POST');
  const stepNo = step === 'prep' ? 0 : step;

  return (
    <div className="space-y-8">
      <ol className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm" aria-label="Passos">
        {[
          { n: 1, t: 'O teu anúncio' },
          { n: 2, t: 'Investimento' },
        ].map((s) => (
          <li
            key={s.n}
            className="flex items-center gap-2"
            aria-current={stepNo === s.n ? 'step' : undefined}
          >
            <span
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold',
                stepNo === s.n
                  ? 'bg-brand-600 text-white'
                  : stepNo > s.n
                    ? 'bg-emerald-500 text-white'
                    : 'bg-slate-200 text-slate-600',
              )}
            >
              {stepNo > s.n ? <Check className="h-4 w-4" /> : s.n}
            </span>
            <span className={cn('font-medium', stepNo === s.n ? 'text-slate-900' : 'text-slate-500')}>
              Passo {s.n} — {s.t}
            </span>
          </li>
        ))}
        <li className="ml-auto text-xs text-slate-500" aria-live="polite">
          {saveState === 'saving' && (
            <span className="flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" /> A guardar…
            </span>
          )}
          {saveState === 'saved' && 'Rascunho guardado'}
          {saveState === 'error' && <span className="text-red-600">Falha ao guardar</span>}
        </li>
      </ol>

      {submitErr && <Alert tone="error">{submitErr}</Alert>}

      {step === 'prep' && (
        <Card className="mx-auto max-w-2xl">
          <CardHeader
            title="Antes de começar"
            description="Escolha onde vai anunciar e com que Página. Depois são só dois passos."
          />
          <CardBody className="space-y-8">
            <fieldset>
              <legend className="mb-3 text-sm font-semibold text-slate-800">Plataforma</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {opts.data.providers.map((p: any) => (
                  <label
                    key={p.provider}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm',
                      d.provider === p.provider ? 'border-brand-500 bg-brand-50' : 'border-slate-200',
                      !p.enabled && 'cursor-not-allowed opacity-60',
                    )}
                  >
                    <input
                      type="radio"
                      name="provider"
                      className="mt-1"
                      checked={d.provider === p.provider}
                      disabled={!p.enabled}
                      onChange={() => setD((x) => ({ ...x, provider: p.provider }))}
                    />
                    <span>
                      <span className="font-medium">{p.displayName}</span>
                      {!p.enabled && <span className="block text-xs text-slate-500">Em breve</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-3 text-sm font-semibold text-slate-800">
                Página que aparece no anúncio
              </legend>
              {pages.length === 0 ? (
                <Alert tone="warning" title="Ainda não ligou a sua conta">
                  Para anunciar, autorize a Página do Facebook do seu negócio (e o Instagram, se tiver).
                  <div className="mt-3">
                    <Link
                      href="/app/contas"
                      className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                    >
                      <Link2 className="h-4 w-4" /> Vincular conta
                    </Link>
                  </div>
                </Alert>
              ) : (
                <div className="space-y-3">
                  {pages.map((p) => (
                    <label
                      key={p.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-3 rounded-xl border p-4 text-sm',
                        d.pageAssetId === p.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200',
                      )}
                    >
                      <input
                        type="radio"
                        name="page"
                        checked={d.pageAssetId === p.id}
                        onChange={() => {
                          setD((x) => ({ ...x, pageAssetId: p.id }));
                          setErrors({});
                        }}
                      />
                      <span className="font-medium">{p.name}</span>
                    </label>
                  ))}
                  <p className="text-xs text-slate-500">
                    {hasInstagram
                      ? 'O Instagram ligado a esta conta também é usado automaticamente.'
                      : 'Sem Instagram ligado: o anúncio aparece só no Facebook.'}{' '}
                    <Link href="/app/contas" className="text-brand-600 hover:underline">
                      Gerir contas
                    </Link>
                  </p>
                </div>
              )}
              {errors.pageAssetId && (
                <p className="mt-2 text-xs text-red-600" role="alert">
                  {errors.pageAssetId}
                </p>
              )}
            </fieldset>
            <Button className="w-full sm:w-auto" size="lg" onClick={startCampaign} disabled={!pages.length}>
              Começar
            </Button>
          </CardBody>
        </Card>
      )}

      {step === 1 && (
        <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
          <div className="space-y-8">
            <Card>
              <CardHeader
                title="O seu negócio e objectivo"
                description={`Tipo de negócio: ${opts.data.businessType.name}`}
                action={
                  <Link href="/app/perfil" className="text-sm text-brand-600 hover:underline">
                    Alterar
                  </Link>
                }
              />
              <CardBody className="space-y-6">
                <Field label="Nome da campanha" htmlFor="name" error={errors.name} required>
                  <Input
                    id="name"
                    value={d.name ?? ''}
                    maxLength={120}
                    onChange={(e) => update({ name: e.target.value })}
                    aria-invalid={!!errors.name}
                  />
                </Field>
                <fieldset>
                  <legend className="mb-3 text-sm font-medium text-slate-700">O que pretende?</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {objectives.map((o: any) => {
                      const rec = o.objective === opts.data.recommendedObjective;
                      return (
                        <label
                          key={o.objective}
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm',
                            d.objective === o.objective ? 'border-brand-500 bg-brand-50' : 'border-slate-200',
                          )}
                        >
                          <input
                            type="radio"
                            name="objective"
                            className="mt-1"
                            checked={d.objective === o.objective}
                            onChange={() =>
                              update({
                                objective: o.objective,
                                destination: o.destinations[0],
                                callToAction:
                                  o.destinations[0] === 'WHATSAPP'
                                    ? 'WHATSAPP_MESSAGE'
                                    : o.destinations[0] === 'WEBSITE'
                                      ? 'LEARN_MORE'
                                      : d.callToAction,
                                ...(d.creativeSource === 'EXISTING_POST' &&
                                !o.formats?.includes('EXISTING_POST')
                                  ? { creativeSource: 'NEW', existingPostId: null }
                                  : {}),
                              })
                            }
                          />
                          <span>
                            <span className="font-medium">{OBJECTIVE_LABEL[o.objective]}</span>{' '}
                            {rec && <Badge tone="green">Recomendado</Badge>}
                            {o.requires && (
                              <span className="block text-xs text-amber-700">
                                Requer: {o.requires.join('; ')}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {errors.objective && (
                    <p className="mt-1 text-xs text-red-600" role="alert">
                      {errors.objective}
                    </p>
                  )}
                </fieldset>
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Conteúdo"
                description="O texto é seu: nunca o alteramos sem a sua confirmação."
              />
              <CardBody className="space-y-6">
                <fieldset>
                  <legend className="mb-3 text-sm font-medium text-slate-700">Criativo</legend>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded-xl border p-4 text-sm',
                        d.creativeSource === 'NEW' ? 'border-brand-500 bg-brand-50' : 'border-slate-200',
                      )}
                    >
                      <input
                        type="radio"
                        name="src"
                        checked={d.creativeSource === 'NEW'}
                        onChange={() => update({ creativeSource: 'NEW', existingPostId: null })}
                      />{' '}
                      Novo anúncio
                    </label>
                    <label
                      className={cn(
                        'flex items-center gap-2 rounded-xl border p-4 text-sm',
                        d.creativeSource === 'EXISTING_POST'
                          ? 'border-brand-500 bg-brand-50'
                          : 'border-slate-200',
                        postSupported ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
                      )}
                      title={postSupported ? undefined : 'Não disponível para este objectivo'}
                    >
                      <input
                        type="radio"
                        name="src"
                        disabled={!postSupported}
                        checked={d.creativeSource === 'EXISTING_POST'}
                        onChange={() => update({ creativeSource: 'EXISTING_POST', creativeId: null })}
                      />{' '}
                      Publicação existente
                    </label>
                    <label
                      className="flex cursor-not-allowed items-center gap-2 rounded-xl border border-slate-200 p-4 text-sm opacity-60"
                      title="Nenhum fornecedor de IA configurado"
                    >
                      <input type="radio" name="src" disabled /> <Sparkles className="h-4 w-4" /> Assistência
                      IA
                    </label>
                  </div>
                </fieldset>
                {d.creativeSource === 'EXISTING_POST' && (
                  <div className="space-y-3">
                    <p className="text-sm text-slate-600">
                      Escolha uma publicação da Página <b>{pageAsset?.name}</b>. A publicação original não é
                      alterada.
                    </p>
                    {posts.loading ? (
                      <LoadingBlock />
                    ) : !posts.data?.available ? (
                      <Alert tone="warning">{posts.data?.reason ?? 'Publicações indisponíveis.'}</Alert>
                    ) : !posts.data.items.length ? (
                      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-500">
                        Esta Página ainda não tem publicações.
                      </p>
                    ) : (
                      <ul className="space-y-2" aria-label="Publicações da Página">
                        {posts.data.items.map((p: any) => (
                          <li key={p.id}>
                            <label
                              className={cn(
                                'flex items-start gap-3 rounded-xl border p-3 text-sm',
                                d.existingPostId === p.id
                                  ? 'border-brand-500 bg-brand-50'
                                  : 'border-slate-200',
                                p.eligible ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
                              )}
                            >
                              <input
                                type="radio"
                                name="post"
                                className="mt-1"
                                disabled={!p.eligible}
                                checked={d.existingPostId === p.id}
                                onChange={() =>
                                  update({
                                    existingPostId: p.id,
                                    format: 'EXISTING_POST',
                                    primaryText: p.message || 'Publicação existente',
                                  })
                                }
                              />
                              <span className="min-w-0 flex-1">
                                <span className="line-clamp-2">{p.message || '(sem texto)'}</span>
                                <span className="block text-xs text-slate-500">
                                  {p.createdAt ? formatDate(p.createdAt.slice(0, 10)) : ''}
                                  {!p.eligible && ' · não elegível para promoção'}
                                  {p.demo && ' · DEMO'}
                                </span>
                              </span>
                            </label>
                            {d.existingPostId === p.id && p.message && (
                              <button
                                type="button"
                                className="mt-1 text-xs text-brand-600 hover:underline"
                                onClick={() =>
                                  update({
                                    creativeSource: 'NEW',
                                    existingPostId: null,
                                    primaryText: p.message,
                                  })
                                }
                              >
                                Criar um novo anúncio a partir deste texto
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {errors.creativeId && (
                      <p className="text-xs text-red-600" role="alert">
                        {errors.creativeId}
                      </p>
                    )}
                  </div>
                )}
                {d.creativeSource === 'NEW' && (
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-sm font-medium text-slate-700">Escolha da biblioteca</span>
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm hover:bg-slate-50">
                        {uploading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Upload className="h-4 w-4" />
                        )}{' '}
                        Carregar
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
                          className="sr-only"
                          onChange={(e) => e.target.files?.[0] && uploadInline(e.target.files[0])}
                          aria-label="Carregar criativo"
                        />
                      </label>
                    </div>
                    {creatives.loading ? (
                      <LoadingBlock />
                    ) : !creatives.data?.length ? (
                      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-500">
                        Ainda não tem criativos. Carregue uma imagem (mín. 500×500 px) ou vídeo.
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {creatives.data.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => update({ creativeId: c.id })}
                            aria-pressed={d.creativeId === c.id}
                            className={cn(
                              'relative aspect-square overflow-hidden rounded-lg border-2',
                              d.creativeId === c.id ? 'border-brand-600' : 'border-transparent',
                            )}
                          >
                            {c.type === 'IMAGE' ? (
                              <img src={c.url} alt={c.name} className="h-full w-full object-cover" />
                            ) : (
                              <span className="flex h-full items-center justify-center bg-slate-100 text-xs">
                                Vídeo
                              </span>
                            )}
                            {d.creativeId === c.id && (
                              <Check className="absolute right-1 top-1 h-5 w-5 rounded-full bg-brand-600 p-0.5 text-white" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {errors.creativeId && (
                      <p className="mt-1 text-xs text-red-600" role="alert">
                        {errors.creativeId}
                      </p>
                    )}
                  </div>
                )}
                {d.creativeSource !== 'EXISTING_POST' && (
                  <>
                    <Field
                      label="Texto do anúncio"
                      htmlFor="primaryText"
                      error={errors.primaryText}
                      hint={`${(d.primaryText ?? '').length}/${opts.data.textLimits.primaryText} — recomendado até ${opts.data.textLimits.recommendedPrimary} caracteres`}
                      required
                    >
                      <Textarea
                        id="primaryText"
                        maxLength={opts.data.textLimits.primaryText}
                        value={d.primaryText ?? ''}
                        onChange={(e) => update({ primaryText: e.target.value })}
                        aria-invalid={!!errors.primaryText}
                      />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Título"
                        htmlFor="headline"
                        hint={`Recomendado até ${opts.data.textLimits.recommendedHeadline} caracteres`}
                      >
                        <Input
                          id="headline"
                          maxLength={255}
                          value={d.headline ?? ''}
                          onChange={(e) => update({ headline: e.target.value })}
                        />
                      </Field>
                      <Field label="Botão (chamada para acção)" htmlFor="cta">
                        <Select
                          id="cta"
                          value={d.callToAction ?? ''}
                          onChange={(e) => update({ callToAction: e.target.value })}
                        >
                          {CTA_OPTIONS.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                  </>
                )}
                <Field label="Destino" htmlFor="destination" error={errors.destination} required>
                  <Select
                    id="destination"
                    value={d.destination ?? ''}
                    onChange={(e) => update({ destination: e.target.value })}
                  >
                    <option value="" disabled>
                      Escolha…
                    </option>
                    {(objCap?.destinations ?? []).map((x: string) => (
                      <option key={x} value={x}>
                        {DESTINATION_LABEL[x]}
                      </option>
                    ))}
                  </Select>
                </Field>
                {d.destination === 'WHATSAPP' && (
                  <Field
                    label="WhatsApp do negócio"
                    htmlFor="wa"
                    error={errors.whatsappNumber}
                    hint="Use o número WhatsApp Business do perfil."
                  >
                    <Input
                      id="wa"
                      inputMode="tel"
                      value={d.whatsappNumber ?? ''}
                      onChange={(e) => update({ whatsappNumber: e.target.value })}
                      aria-invalid={!!errors.whatsappNumber}
                    />
                  </Field>
                )}
                {d.destination === 'WEBSITE' && (
                  <Field label="Website" htmlFor="url" error={errors.destinationUrl}>
                    <Input
                      id="url"
                      type="url"
                      placeholder="https://"
                      value={d.destinationUrl ?? ''}
                      onChange={(e) => update({ destinationUrl: e.target.value })}
                      aria-invalid={!!errors.destinationUrl}
                    />
                  </Field>
                )}
              </CardBody>
            </Card>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <h2 className="text-sm font-semibold text-slate-700">Pré-visualização</h2>
            <AdPreview
              pageName={pageAsset?.name ?? 'O seu negócio'}
              text={d.creativeSource === 'EXISTING_POST' ? selectedPost?.message : d.primaryText}
              headline={d.creativeSource === 'EXISTING_POST' ? undefined : d.headline}
              cta={d.callToAction}
              mediaUrl={d.creativeSource === 'EXISTING_POST' ? selectedPost?.imageUrl : creative?.url}
              mediaType={d.creativeSource === 'EXISTING_POST' ? 'IMAGE' : creative?.type}
              placement="FACEBOOK"
            />
            <div
              className="rounded-xl border border-slate-200 bg-white p-4 text-sm"
              data-testid="auto-audience"
            >
              <p className="flex items-center gap-2 font-medium text-slate-800">
                <MapPin className="h-4 w-4 text-brand-600" /> Público aplicado automaticamente
              </p>
              <p className="mt-1 text-slate-600">
                {opts.data.audience?.location ?? 'Angola (todo o país)'} · {opts.data.audience?.placements}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Definido pela Puro Marketing com base no seu tipo de negócio.
              </p>
            </div>
            <Button className="w-full" size="lg" onClick={goStep2}>
              Continuar para investimento
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => setStep('prep')}>
              Mudar plataforma ou Página
            </Button>
          </aside>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
          <div className="space-y-8">
            <Card>
              <CardHeader title="Quando" description="Datas no fuso de Luanda (dias inclusivos)." />
              <CardBody className="space-y-4">
                <fieldset className="flex flex-wrap gap-3 text-sm">
                  <legend className="sr-only">Início</legend>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="sm"
                      checked={d.startMode === 'AFTER_APPROVAL'}
                      onChange={() => update({ startMode: 'AFTER_APPROVAL' })}
                    />{' '}
                    Após aprovação
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="sm"
                      checked={d.startMode === 'SCHEDULED'}
                      onChange={() => update({ startMode: 'SCHEDULED' })}
                    />{' '}
                    Início agendado
                  </label>
                </fieldset>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label={
                      d.startMode === 'SCHEDULED' ? 'Data de início' : 'Início previsto (após aprovação)'
                    }
                    htmlFor="start"
                  >
                    <Input
                      id="start"
                      type="date"
                      min={opts.data.today}
                      value={d.startDate ?? ''}
                      onChange={(e) =>
                        update({
                          startDate: e.target.value,
                          endDate: d.endDate && d.endDate < e.target.value ? e.target.value : d.endDate,
                        })
                      }
                    />
                  </Field>
                  <Field label="Data de fim" htmlFor="end">
                    <Input
                      id="end"
                      type="date"
                      min={d.startDate ?? opts.data.today}
                      value={d.endDate ?? ''}
                      onChange={(e) => update({ endDate: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Duração rápida">
                  {opts.data.quickDurations.map((n: number) => (
                    <Button
                      key={n}
                      type="button"
                      size="sm"
                      variant={localDays === n ? 'primary' : 'secondary'}
                      onClick={() => update({ endDate: addDays(d.startDate, n - 1) })}
                    >
                      {n} dias
                    </Button>
                  ))}
                </div>
                <p className="text-sm text-slate-600">
                  {localDays > 0
                    ? `${localDays} dia(s): ${formatDate(d.startDate)} a ${formatDate(d.endDate)}`
                    : 'Datas inválidas'}
                </p>
                <Field label="Se a aprovação demorar" htmlFor="delay">
                  <Select
                    id="delay"
                    value={d.approvalDelayPolicy}
                    onChange={(e) => update({ approvalDelayPolicy: e.target.value })}
                  >
                    <option value="KEEP_DURATION_WITH_CONFIRMATION">
                      Manter a duração, com a minha confirmação
                    </option>
                    <option value="REQUEST_RESCHEDULE">Pedir-me novas datas</option>
                  </Select>
                </Field>
                <p className="text-xs text-slate-500">
                  As datas nunca são deslocadas sem o seu conhecimento.
                </p>
                <Field label="Horário" htmlFor="sched">
                  <Select
                    id="sched"
                    value={d.scheduleMode}
                    onChange={(e) => update({ scheduleMode: e.target.value })}
                  >
                    <option value="AUTO">Automático (recomendado)</option>
                    <option value="BUSINESS_HOURS" disabled>
                      Horário comercial — ainda indisponível
                    </option>
                    <option value="CUSTOM" disabled>
                      Horário específico — indisponível
                    </option>
                  </Select>
                </Field>
                <p className="text-xs text-slate-500">
                  Nesta versão os anúncios são veiculados no horário automático da plataforma. A programação
                  por horário comercial será activada após homologação.
                </p>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Investimento" />
              <CardBody className="space-y-3">
                <Field
                  label="Valor diário (Kz)"
                  htmlFor="daily"
                  hint={
                    limits
                      ? `Entre ${formatKz(limits.minDailyMinor)} e ${formatKz(limits.maxDailyMinor)} por dia. Valor médio — o consumo diário pode variar.`
                      : undefined
                  }
                >
                  <Input
                    id="daily"
                    inputMode="numeric"
                    value={d.dailyMinor ? String(Math.round(d.dailyMinor / 100)) : ''}
                    onChange={(e) => {
                      const v = Number(e.target.value.replace(/\D/g, ''));
                      update({ dailyMinor: v ? v * 100 : undefined });
                    }}
                  />
                </Field>
                <p className="text-sm text-slate-600">
                  {localDays} dia(s) × {formatKz(d.dailyMinor ?? 0)} = <b>{formatKz(localMedia)}</b> de
                  investimento em mídia
                </p>
                <Alert tone="info">{opts.data.reachEstimate.reason}</Alert>
              </CardBody>
            </Card>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Card>
              <CardHeader title="Resumo" />
              <CardBody className="space-y-2 text-sm">
                {quoteErr && <Alert tone="error">{quoteErr}</Alert>}
                {quote ? (
                  <dl className="space-y-1.5">
                    <div className="flex justify-between">
                      <dt>Investimento em mídia</dt>
                      <dd className="font-medium">{formatKz(quote.mediaMinor)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Taxa de serviço PM2.0</dt>
                      <dd>{formatKz(quote.feeMinor)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Impostos</dt>
                      <dd>{quote.taxMinor ? formatKz(quote.taxMinor) : 'Não aplicável/configurado'}</dd>
                    </div>
                    <div className="flex justify-between border-t pt-2 text-base font-semibold">
                      <dt>Total</dt>
                      <dd data-testid="quote-total" data-fresh={quoteFresh ? 'true' : 'false'}>
                        {formatKz(quote.totalMinor)}
                      </dd>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <dt>Saldo disponível</dt>
                      <dd>{formatKz(available)}</dd>
                    </div>
                    {due > 0 && (
                      <div className="flex justify-between font-medium text-amber-700">
                        <dt>Valor em falta</dt>
                        <dd>{formatKz(due)}</dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  !quoteErr && <LoadingBlock label="A calcular…" />
                )}
                {quote?.illustrative && (
                  <Badge tone="amber">Taxa ilustrativa (desenvolvimento) — não comercial</Badge>
                )}
                <p className="text-xs text-slate-500">
                  Moeda: Kz. Contas publicitárias noutras moedas usam cotação registada e válida no momento da
                  publicação.
                </p>
                {due > 0 && (
                  <div className="space-y-3 border-t pt-3">
                    <Field label="Pagar valor em falta com" htmlFor="pm">
                      <Select
                        id="pm"
                        value={d.paymentMethod ?? ''}
                        onChange={(e) => setD((x) => ({ ...x, paymentMethod: e.target.value }))}
                      >
                        <option value="" disabled>
                          Escolha…
                        </option>
                        {opts.data.paymentMethods.includes('GPO') && (
                          <option value="GPO">Multicaixa Express</option>
                        )}
                        {opts.data.paymentMethods.includes('REF') && (
                          <option value="REF">Referência bancária</option>
                        )}
                        {opts.data.paymentMethods.includes('UMM') && (
                          <option value="UMM">Unitel Money</option>
                        )}
                      </Select>
                    </Field>
                    {!opts.data.paymentMethods.length && (
                      <Alert tone="warning">
                        Pagamentos indisponíveis de momento. Carregue saldo mais tarde.
                      </Alert>
                    )}
                    {d.paymentMethod === 'GPO' && (
                      <Field label="Telemóvel do pagador" htmlFor="phone">
                        <Input
                          id="phone"
                          inputMode="tel"
                          placeholder="9XX XXX XXX"
                          value={d.phoneNumber ?? ''}
                          onChange={(e) => setD((x) => ({ ...x, phoneNumber: e.target.value }))}
                        />
                      </Field>
                    )}
                    {opts.data.paymentEnvironment !== 'production' && (
                      <Badge tone="blue">
                        Pagamentos em {opts.data.paymentEnvironment} — sem dinheiro real
                      </Badge>
                    )}
                  </div>
                )}
                <label className="flex items-start gap-2 border-t pt-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={terms}
                    onChange={(e) => setTerms(e.target.checked)}
                  />
                  <span>
                    Confirmo o resumo e aceito que a campanha seja avaliada pela Puro Marketing e pela
                    plataforma antes da veiculação.
                  </span>
                </label>
                {submitErr && <Alert tone="error">{submitErr}</Alert>}
                <Button
                  className="w-full"
                  size="lg"
                  onClick={submit}
                  loading={submitting}
                  disabled={!quoteFresh}
                  aria-describedby="quote-state"
                >
                  Pagar e enviar campanha
                </Button>
                <Button variant="ghost" className="w-full" onClick={() => setStep(1)}>
                  Voltar ao passo 1
                </Button>
              </CardBody>
            </Card>
          </aside>
        </div>
      )}
      <p className="flex items-center gap-1 text-xs text-slate-500">
        <Megaphone className="h-3 w-3" /> Depois do pagamento, a campanha é avaliada pela Puro Marketing antes
        de ser publicada.
      </p>
    </div>
  );
}
