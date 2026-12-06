'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Circle, HelpCircle, X } from 'lucide-react';
import { Button, Card, CardBody, CardHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

type StepKey = 'profile' | 'business' | 'social' | 'wallet' | 'campaign' | 'results';
interface State {
  tutorial: {
    currentStep: StepKey | null;
    completedSteps: StepKey[];
    dismissed: boolean;
    completed: boolean;
    restartCount: number;
  };
  checklist: { key: StepKey; done: boolean }[];
  autoStart: boolean;
}

/** Passos do tutorial: cada um destaca o item de menu correspondente e leva à página certa. */
export const TOUR_STEPS: { key: StepKey; title: string; text: string; href: string }[] = [
  {
    key: 'profile',
    title: 'O seu perfil',
    text: 'Confirme o seu e-mail e os seus dados de acesso. É o primeiro passo para enviar campanhas.',
    href: '/app/definicoes',
  },
  {
    key: 'business',
    title: 'O seu negócio',
    text: 'Diga-nos que tipo de negócio tem. Usamos isto para escolher automaticamente o público certo.',
    href: '/app/perfil',
  },
  {
    key: 'social',
    title: 'Ligar as redes sociais',
    text: 'Autorize a Página do Facebook (e o Instagram). Nunca pedimos a sua palavra-passe.',
    href: '/app/contas',
  },
  {
    key: 'wallet',
    title: 'Carregar a carteira',
    text: 'Pode carregar saldo antes ou pagar só o que faltar quando criar a campanha.',
    href: '/app/carteira',
  },
  {
    key: 'campaign',
    title: 'Criar a primeira campanha',
    text: 'São só dois passos: o seu anúncio e o investimento. A equipa revê antes de publicar.',
    href: '/app/campanhas/nova',
  },
  {
    key: 'results',
    title: 'Acompanhar os resultados',
    text: 'Veja impressões, cliques e conversas de cada campanha nos relatórios.',
    href: '/app/relatorios',
  },
];

interface Ctx {
  state: State | null;
  active: boolean;
  index: number;
  start: () => void;
  restart: () => Promise<void>;
  next: () => void;
  back: () => void;
  skip: () => Promise<void>;
  reload: () => void;
  saving: boolean;
  saveError: string | null;
}
const OnboardingCtx = createContext<Ctx | null>(null);
export const useOnboarding = () => useContext(OnboardingCtx);

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
  const { me, orgId } = useSession();
  const [state, setState] = useState<State | null>(null);
  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const autoTried = useRef<string | null>(null);
  const path = usePathname();

  const reload = useCallback(() => {
    if (!orgId) return;
    api
      .get<State>('/onboarding')
      .then(setState)
      .catch(() => undefined);
  }, [orgId]);
  useEffect(() => {
    setState(null);
    reload();
  }, [reload]);

  // Primeira utilização: abre automaticamente no Dashboard (uma vez por organização e sessão).
  useEffect(() => {
    if (!state || !orgId || autoTried.current === orgId || path !== '/app') return;
    autoTried.current = orgId;
    if (state.autoStart && me?.organizations.length) {
      const i = Math.max(
        0,
        TOUR_STEPS.findIndex((s) => s.key === state.tutorial.currentStep),
      );
      setIndex(i);
      setActive(true);
    }
  }, [state, orgId, path, me]);

  /** Grava no servidor e devolve se ficou guardado (o erro é mostrado no cartão do tutorial). */
  const save = useCallback(async (b: Record<string, unknown>): Promise<boolean> => {
    setSaving(true);
    try {
      setState(await api.put<State>('/onboarding', b));
      setSaveError(null);
      return true;
    } catch {
      setSaveError('Não foi possível guardar o progresso. Verifique a ligação e tente de novo.');
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      state,
      active,
      index,
      reload,
      saving,
      saveError,
      start: () => {
        setSaveError(null);
        setIndex(0);
        setActive(true);
      },
      restart: async () => {
        const s = await api.post<State>('/onboarding/restart');
        setState(s);
        setIndex(0);
        setActive(true);
      },
      next: () => {
        const done = [...new Set([...(state?.tutorial.completedSteps ?? []), TOUR_STEPS[index].key])];
        if (index >= TOUR_STEPS.length - 1) {
          save({ completedSteps: done, completed: true }).then((ok) => ok && setActive(false));
        } else {
          setIndex(index + 1);
          save({ completedSteps: done, currentStep: TOUR_STEPS[index + 1].key });
        }
      },
      back: () => {
        if (index > 0) {
          setIndex(index - 1);
          save({ currentStep: TOUR_STEPS[index - 1].key });
        }
      },
      // Só fecha depois de o servidor confirmar; se falhar, o cartão fica aberto com o erro (evita reaparecer).
      skip: async () => {
        if (await save({ dismissed: true, currentStep: TOUR_STEPS[index].key })) setActive(false);
      },
    }),
    [state, active, index, reload, save, saving, saveError],
  );
  return <OnboardingCtx.Provider value={value}>{children}</OnboardingCtx.Provider>;
}

/** Cartão do tutorial (não bloqueia a página) + destaque do item de menu do passo actual. */
export function OnboardingTour() {
  const ctx = useOnboarding();
  const step = ctx?.active ? TOUR_STEPS[ctx.index] : null;
  useEffect(() => {
    if (!step) return;
    const els = Array.from(
      document.querySelectorAll<HTMLElement>(`[data-tour="${step.href}"], [data-tour="menu"]`),
    ).filter((el) => el.offsetParent !== null);
    // No telemóvel o menu lateral está fechado: destaca o botão "Abrir menu".
    const targets = els.some((e) => e.dataset.tour === step.href)
      ? els.filter((e) => e.dataset.tour === step.href)
      : els;
    targets.forEach((el) => el.classList.add('tour-highlight'));
    return () => targets.forEach((el) => el.classList.remove('tour-highlight'));
  }, [step]);
  if (!ctx || !step) return null;
  const done = ctx.state?.checklist.find((c) => c.key === step.key)?.done;
  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      className="fixed inset-x-4 bottom-4 z-40 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:inset-x-auto sm:right-6 sm:w-96"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium text-brand-600">
          Passo {ctx.index + 1} de {TOUR_STEPS.length}
        </p>
        <button
          type="button"
          onClick={ctx.skip}
          disabled={ctx.saving}
          className="rounded p-1 text-slate-400 hover:bg-slate-100"
          aria-label="Fechar tutorial"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <h2 id="tour-title" className="mt-1 text-base font-semibold text-slate-900">
        {step.title} {done && <CheckCircle2 className="inline h-4 w-4 text-emerald-500" aria-label="feito" />}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.text}</p>
      {ctx.saveError && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {ctx.saveError}
        </p>
      )}
      <Link href={step.href} className="mt-3 inline-block text-sm font-medium text-brand-600 hover:underline">
        Abrir esta página
      </Link>
      <div className="mt-5 flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={ctx.skip} loading={ctx.saving}>
          Saltar tutorial
        </Button>
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" size="sm" onClick={ctx.back} disabled={ctx.index === 0}>
            Anterior
          </Button>
          <Button size="sm" onClick={ctx.next} disabled={ctx.saving}>
            {ctx.index === TOUR_STEPS.length - 1 ? 'Concluir' : 'Seguinte'}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Menu Ajuda no cabeçalho: repetir o tutorial e contactar o suporte. */
export function HelpMenu() {
  const ctx = useOnboarding();
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  if (!ctx) return null;
  return (
    <div className="relative">
      <button
        type="button"
        className="relative flex h-10 w-10 shrink-0 sm:h-12 sm:w-12 items-center justify-center rounded-full border border-ink-200 bg-white text-ink-600 transition hover:border-primary-200 hover:text-primary-600"
        aria-label="Ajuda"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <HelpCircle className="h-5 w-5" />
      </button>
      {open && (
        <ul className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg">
          <li>
            <button
              type="button"
              className="w-full px-4 py-2 text-left hover:bg-slate-50"
              onClick={() => {
                setOpen(false);
                ctx.restart();
              }}
            >
              Repetir tutorial
            </button>
          </li>
          <li>
            <Link href="/app/suporte" className="block px-4 py-2 hover:bg-slate-50">
              Pedir ajuda ao suporte
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}

/** Lista de configuração no Dashboard — calculada no servidor a partir dos dados reais. */
export function SetupChecklist() {
  const ctx = useOnboarding();
  const list = ctx?.state?.checklist;
  if (!list || list.every((c) => c.done)) return null;
  const doneCount = list.filter((c) => c.done).length;
  return (
    <Card className="mb-8">
      <CardHeader
        title="Configuração inicial"
        description={`${doneCount} de ${list.length} concluídos`}
        action={
          <Button size="sm" variant="secondary" onClick={ctx!.start}>
            Ver tutorial
          </Button>
        }
      />
      <CardBody>
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
          <div
            className="h-full rounded-full bg-emerald-500"
            style={{ width: `${(doneCount / list.length) * 100}%` }}
          />
        </div>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label="Configuração inicial">
          {list.map((c) => {
            const s = TOUR_STEPS.find((t) => t.key === c.key)!;
            return (
              <li key={c.key}>
                <Link
                  href={s.href}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border p-3 text-sm',
                    c.done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 hover:bg-slate-50',
                  )}
                >
                  {c.done ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" aria-label="concluído" />
                  ) : (
                    <Circle className="h-5 w-5 shrink-0 text-slate-300" aria-label="por fazer" />
                  )}
                  {s.title}
                </Link>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
