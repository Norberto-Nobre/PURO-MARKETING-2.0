'use client';
import { Alert, Card, CardBody, CardHeader, PageHeader } from '@/components/ui';
export default function Planos() {
  return (
    <>
      <PageHeader title="Planos" />
      <Alert tone="info" className="mb-6">
        Os planos e preços comerciais são definidos pela Puro Marketing e ainda não foram publicados.
        Actualmente paga apenas o investimento de cada campanha mais a taxa de serviço apresentada no resumo.
      </Alert>
      <Card>
        <CardHeader title="Plano actual" />
        <CardBody className="text-sm text-slate-600">Pagamento por campanha (sem subscrição).</CardBody>
      </Card>
    </>
  );
}
