'use client';
import { Image as ImageIcon, Sparkles, Type, Video } from 'lucide-react';
import { Alert, Badge, Card, CardBody, CardHeader, PageHeader } from '@/components/ui';

export default function CriativosIA() {
  const items = [
    {
      i: Type,
      t: 'Texto com IA',
      d: 'Sugestões de texto para anúncios — nunca substituem o seu texto automaticamente.',
    },
    { i: ImageIcon, t: 'Imagens com IA', d: 'Geração de imagens para criativos.' },
    { i: Video, t: 'Vídeo com IA', d: 'Geração de vídeos curtos.' },
  ];
  return (
    <>
      <PageHeader
        title="Criativos IA"
        description="Funcionalidades opcionais, activadas apenas com fornecedores configurados."
      />
      <Alert tone="info" className="mb-6" title="Ainda não disponível">
        Nenhum fornecedor de IA está configurado nesta instalação. Quando activado, verá o custo em créditos e
        terá de dar consentimento antes de gerar. Nada gerado é publicado sem a sua aprovação.
      </Alert>
      <div className="grid gap-4 md:grid-cols-3">
        {items.map((x) => (
          <Card key={x.t} className="opacity-80">
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <x.i className="h-4 w-4" /> {x.t}
                </span>
              }
              action={<Badge>Indisponível</Badge>}
            />
            <CardBody className="text-sm text-slate-600">{x.d}</CardBody>
          </Card>
        ))}
      </div>
      <p className="mt-6 flex items-center gap-2 text-xs text-slate-500">
        <Sparkles className="h-3 w-3" /> Créditos de IA: 0 (planos e preços definidos pela administração).
      </p>
    </>
  );
}
