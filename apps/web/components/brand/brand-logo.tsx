import { cn } from '@/lib/utils';

/** Proporção real dos ficheiros oficiais (531 × 455, fundo transparente). */
const RATIO = 531 / 455;

/**
 * Logótipo oficial PM2.0. `blue` em fundos brancos/claros; `white` em fundos azuis ou sobre vídeo escurecido.
 * Usa sempre os ficheiros originais (sem redesenho, sem alterar cores nem proporções).
 */
export function BrandLogo({
  variant = 'blue',
  height = 40,
  className,
  withName = false,
  priority = false,
}: {
  variant?: 'blue' | 'white';
  height?: number;
  className?: string;
  withName?: boolean;
  priority?: boolean;
}) {
  const width = Math.round(height * RATIO);
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <img
        src={variant === 'white' ? '/brand/logo-white.webp' : '/brand/logo-blue.webp'}
        width={width}
        height={height}
        alt={withName ? '' : 'Puro Marketing 2.0'}
        aria-hidden={withName || undefined}
        className="shrink-0 select-none"
        style={{ width, height }}
        decoding="async"
        fetchPriority={priority ? 'high' : undefined}
        draggable={false}
      />
      {withName && (
        <span
          className={cn(
            'whitespace-nowrap text-[1.35rem] font-extrabold tracking-tight',
            variant === 'white' ? 'text-white' : 'text-ink-900',
          )}
        >
          Puro Marketing 2.0
        </span>
      )}
    </span>
  );
}
