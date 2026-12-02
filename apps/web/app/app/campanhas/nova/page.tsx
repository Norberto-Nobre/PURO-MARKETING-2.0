'use client';
import { PageHeader } from '@/components/ui';
import { CampaignWizard } from '@/components/campaign/wizard';
export default function Nova() {
  return (
    <>
      <PageHeader
        title="Criar campanha"
        description="Dois passos: o seu anúncio, depois investimento e pagamento."
      />
      <CampaignWizard />
    </>
  );
}
