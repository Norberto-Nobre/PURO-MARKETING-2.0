'use client';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { businessProfileSchema } from '@pm2/contracts';
import { MapPin } from 'lucide-react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Textarea,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function Perfil() {
  const { data, error, loading, reload } = useApi<any>('/business-profile');
  const types = useApi<any>('/business-types');
  const { me, orgId } = useSession();
  const role = me?.organizations.find((o) => o.id === orgId)?.role;
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const form = useForm<any>({
    resolver: zodResolver(businessProfileSchema) as any,
    defaultValues: { language: 'pt-AO', province: 'Luanda' },
  });
  const { register, handleSubmit, reset, watch, setValue, formState } = form;
  useEffect(() => {
    if (data?.profile) {
      const p = data.profile;
      reset({
        ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? ''])),
        latitude: p.latitude ?? null,
        longitude: p.longitude ?? null,
        language: 'pt-AO',
      });
    } else if (data)
      reset({
        tradeName: data.organization.name,
        language: 'pt-AO',
        province: 'Luanda',
        businessTypeSlug: '',
      });
  }, [data, reset]);
  const slug = watch('businessTypeSlug');
  const filtered = useMemo(() => {
    const items = types.data?.items ?? [];
    const n = search.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return n
      ? items.filter((t: any) => t.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(n))
      : items;
  }, [types.data, search]);
  if (loading || types.loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const readOnly = role === 'COLLABORATOR';
  const onSubmit = handleSubmit(async (v) => {
    try {
      const r = await api.put('/business-profile', {
        ...v,
        latitude: v.latitude === '' ? null : v.latitude,
        longitude: v.longitude === '' ? null : v.longitude,
      });
      setToast({
        m: r.needsReview ? 'Perfil guardado. O tipo "Outro" será revisto pela equipa.' : 'Perfil guardado.',
        t: 'success',
      });
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  });
  const useLocation = () => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        setValue('latitude', Number(pos.coords.latitude.toFixed(6)));
        setValue('longitude', Number(pos.coords.longitude.toFixed(6)));
      },
      () => setToast({ m: 'Não foi possível obter a localização.', t: 'error' }),
    );
  };
  const e = formState.errors as any;
  return (
    <>
      <PageHeader
        title="Perfil do negócio"
        description="Configure uma vez; usamos estes dados para preparar cada campanha."
      />
      {data.profile?.needsReview && (
        <Alert tone="info" className="mb-4">
          O tipo de negócio indicado está em revisão pela equipa da Puro Marketing.
        </Alert>
      )}
      {readOnly && (
        <Alert tone="info" className="mb-4">
          Apenas proprietário ou administrador podem alterar o perfil.
        </Alert>
      )}
      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={readOnly} className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Identificação" />
            <CardBody className="space-y-4">
              <Field label="Nome comercial" htmlFor="tradeName" error={e.tradeName?.message} required>
                <Input id="tradeName" {...register('tradeName')} aria-invalid={!!e.tradeName} />
              </Field>
              <Field label="Razão social" htmlFor="legalName">
                <Input id="legalName" {...register('legalName')} />
              </Field>
              <Field label="NIF" htmlFor="nif" error={e.nif?.message} hint="Quando aplicável.">
                <Input id="nif" {...register('nif')} />
              </Field>
              <Field label="E-mail" htmlFor="pemail" error={e.email?.message}>
                <Input id="pemail" type="email" {...register('email')} />
              </Field>
              <Field label="Contacto" htmlFor="phone" error={e.phone?.message}>
                <Input id="phone" inputMode="tel" {...register('phone')} />
              </Field>
              <Field label="Website" htmlFor="website" error={e.website?.message}>
                <Input id="website" type="url" placeholder="https://" {...register('website')} />
              </Field>
              <Field
                label="WhatsApp Business"
                htmlFor="whatsappNumber"
                error={e.whatsappNumber?.message}
                hint="Usado como destino de conversas nos anúncios."
              >
                <Input
                  id="whatsappNumber"
                  inputMode="tel"
                  placeholder="923 000 000"
                  {...register('whatsappNumber')}
                />
              </Field>
            </CardBody>
          </Card>
          <div className="space-y-6">
            <Card>
              <CardHeader title="Tipo de negócio" />
              <CardBody className="space-y-3">
                <Input
                  aria-label="Pesquisar tipo de negócio"
                  placeholder="Pesquisar (ex.: barbearia, ginásio…)"
                  value={search}
                  onChange={(ev) => setSearch(ev.target.value)}
                />
                <Field label="Tipo" htmlFor="businessTypeSlug" error={e.businessTypeSlug?.message} required>
                  <Select id="businessTypeSlug" {...register('businessTypeSlug')}>
                    <option value="">Escolha…</option>
                    {filtered.map((t: any) => (
                      <option key={t.slug} value={t.slug}>
                        {t.name} — {t.category}
                      </option>
                    ))}
                    <option value="outro">Outro</option>
                  </Select>
                </Field>
                {slug === 'outro' && (
                  <Field label="Descreva o seu negócio" htmlFor="businessTypeOther">
                    <Input id="businessTypeOther" {...register('businessTypeOther')} />
                  </Field>
                )}
                {types.data?.items.find((t: any) => t.slug === slug)?.regulated !== 'NONE' &&
                  slug &&
                  slug !== 'outro' && (
                    <Alert tone="warning">
                      Categoria com regras especiais de publicidade: as campanhas passam por revisão especial.
                    </Alert>
                  )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Localização e horário" />
              <CardBody className="space-y-4">
                <Field label="Província" htmlFor="province" required>
                  <Select id="province" {...register('province')}>
                    {(types.data?.provinces ?? []).map((p: string) => (
                      <option key={p}>{p}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Município" htmlFor="municipality">
                  <Input id="municipality" {...register('municipality')} />
                </Field>
                <Field label="Endereço" htmlFor="address">
                  <Input id="address" {...register('address')} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Latitude" htmlFor="lat">
                    <Input
                      id="lat"
                      inputMode="decimal"
                      {...register('latitude', {
                        setValueAs: (v) => (v === '' || v === null ? null : Number(v)),
                      })}
                    />
                  </Field>
                  <Field label="Longitude" htmlFor="lng">
                    <Input
                      id="lng"
                      inputMode="decimal"
                      {...register('longitude', {
                        setValueAs: (v) => (v === '' || v === null ? null : Number(v)),
                      })}
                    />
                  </Field>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={useLocation}>
                  <MapPin className="h-4 w-4" /> Usar a minha localização
                </Button>
                <Field label="Horário de funcionamento" htmlFor="openingHours">
                  <Textarea
                    id="openingHours"
                    placeholder="Seg–Sex 08:00–18:00; Sáb 09:00–13:00"
                    {...register('openingHours')}
                  />
                </Field>
                <Field label="Cor da marca" htmlFor="brandPrimaryColor" hint="Ex.: #312e81">
                  <Input id="brandPrimaryColor" {...register('brandPrimaryColor')} />
                </Field>
              </CardBody>
            </Card>
          </div>
        </fieldset>
        {!readOnly && (
          <div className="mt-6 flex justify-end">
            <Button type="submit" loading={formState.isSubmitting}>
              Guardar perfil
            </Button>
          </div>
        )}
      </form>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
