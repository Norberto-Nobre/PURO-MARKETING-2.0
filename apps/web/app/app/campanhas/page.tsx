'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Megaphone, Search } from 'lucide-react';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  StatusBadge,
  Table,
  Td,
} from '@/components/ui';
import { useApi } from '@/lib/api';
import { OBJECTIVE_LABEL, STATUS_LABEL } from '@/lib/labels';
import { formatDate, formatKz } from '@/lib/utils';

export default function Campanhas() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  // Pesquisa global do cabeçalho: /app/campanhas?q=…
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('q') ?? '';
    if (initial) {
      setQ(initial);
      setTerm(initial);
    }
  }, []);
  const { data, error, loading, reload } = useApi<any[]>(
    `/campaigns?${new URLSearchParams({ ...(status ? { status } : {}), ...(term ? { q: term } : {}) })}`,
  );
  return (
    <>
      <PageHeader
        title="Minhas campanhas"
        actions={
          <Link href="/app/campanhas/nova">
            <Button>Criar campanha</Button>
          </Link>
        }
      />
      <Card>
        <form
          className="flex flex-wrap gap-3 border-b p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTerm(q);
          }}
          role="search"
        >
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              aria-label="Pesquisar campanhas"
              placeholder="Pesquisar por nome"
              className="pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Select
            aria-label="Filtrar por estado"
            className="w-full sm:w-64"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Todos os estados</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary">
            Filtrar
          </Button>
        </form>
        {loading ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : (
          <Table
            head={['Campanha', 'Estado', 'Objectivo', 'Período', 'Total', '']}
            empty={
              <EmptyState
                icon={Megaphone}
                title="Nenhuma campanha encontrada"
                description="Crie a sua primeira campanha em dois passos."
              />
            }
          >
            {data!.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <Td className="max-w-[240px] truncate font-medium text-slate-900">
                  <Link href={`/app/campanhas/${c.id}`} className="hover:underline">
                    {c.name}
                  </Link>
                </Td>
                <Td>
                  <StatusBadge status={c.status} />
                </Td>
                <Td>{OBJECTIVE_LABEL[c.objective] ?? '—'}</Td>
                <Td>{c.startDate ? `${formatDate(c.startDate)} – ${formatDate(c.endDate)}` : '—'}</Td>
                <Td>{formatKz(c.totalMinor)}</Td>
                <Td>
                  <Link
                    href={
                      c.status === 'RASCUNHO' || c.status === 'ALTERACOES_SOLICITADAS'
                        ? `/app/campanhas/${c.id}/editar`
                        : `/app/campanhas/${c.id}`
                    }
                    className="text-sm text-brand-600 hover:underline"
                  >
                    {c.status === 'RASCUNHO' || c.status === 'ALTERACOES_SOLICITADAS'
                      ? 'Continuar'
                      : 'Detalhe'}
                  </Link>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
