'use client';
import { use } from 'react';
import { PageHeader } from '@/components/ui';
import { CampaignWizard } from '@/components/campaign/wizard';
export default function Editar({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <>
      <PageHeader title="Editar campanha" description="O rascunho é guardado automaticamente." />
      <CampaignWizard campaignId={id} />
    </>
  );
}
