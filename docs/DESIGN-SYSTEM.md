# Design system — PM2.0

Regras de marca: ver [IDENTIDADE-VISUAL-PURO-MARKETING.md](IDENTIDADE-VISUAL-PURO-MARKETING.md).

## Tokens

| Camada           | Ficheiro                        | Conteúdo                                                                                  |
| ---------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| Variáveis CSS    | `apps/web/app/globals.css`      | `--pm-primary/secondary/accent/dark/white`, `--pm-surface`, `--pm-border`, `--pm-overlay` |
| Escalas Tailwind | `apps/web/lib/brand-tokens.cjs` | `primary`, `secondary`, `accent`, `ink`, `danger`, `surface`, `field` + aliases antigos   |
| Configuração     | `apps/web/tailwind.config.ts`   | `theme.colors` substituído; fonte, sombras `card`/`soft`/`auth`, raios `2.5xl`/`4xl`      |

Escalas: 50–400 = mistura com branco (6/12/22/40/65 %), 500 = 88 %, **600 = cor oficial**, 700–950 = mistura com o azul escuro. `ink` = neutros derivados de `#1C2A33`. Modificadores de opacidade (`bg-primary-600/50`) funcionam via `color-mix(... transparent)`.

Em gráficos (recharts) usar `var(--pm-primary)`, `var(--pm-border)` etc. — nunca HEX. Excepções inevitáveis (metadados `themeColor`, exemplo de cor no perfil) levam o comentário `brand-check: allow`.

## Componentes

| Componente                                                                            | Local                                        | Notas                                                                      |
| ------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| `BrandLogo`                                                                           | `components/brand/brand-logo.tsx`            | `variant="blue" \| "white"`, `height`, `withName`                          |
| `AuthVideoBackground`                                                                 | `components/brand/auth-video-background.tsx` | vídeo + poster + alternativas                                              |
| `AuthLayout`, `AuthCardHeader`                                                        | `components/brand/auth-layout.tsx`           | composição das telas de autenticação                                       |
| `AuthField/Input/PasswordInput/Submit/Checkbox`, `SocialAuth`                         | `components/brand/auth-form.tsx`             | campos acessíveis (`aria-invalid`, `aria-describedby`, erros `role=alert`) |
| `AppShell` (sidebar, cabeçalho, pesquisa)                                             | `components/shell.tsx`                       | cliente e administração                                                    |
| `Card`, `Stat`, `Alert`, `Badge`, `StatusBadge`, `EmptyState`, `PageHeader`, `Modal`… | `components/ui/index.tsx`                    | restilizados com os tokens                                                 |
| `KpiCard`, `Variation`                                                                | `app/app/page.tsx`                           | cartões do dashboard                                                       |

## Acessibilidade

Foco visível (contorno `--pm-primary`), ligação "saltar para o conteúdo", `aria-label` nos botões de ícone, estados nunca só por cor (ícone + texto), contraste AA do texto sobre o vídeo garantido pela sobreposição, `prefers-reduced-motion` respeitado.

## Responsividade

Testado em 360, 390, 768, 1024, 1280, 1440 e 1920 px de largura: sidebar fixa a partir de 1024 px (menu em diálogo abaixo), cartões em 1/2/4 colunas, tabela com scroll horizontal próprio, sem scroll horizontal da página (verificado nos testes E2E com `expectNoHorizontalScroll`).

## Capturas

`docs/screenshots/design-homologacao/` — geradas por `CAPTURE_SCREENSHOTS=1 npm run test:e2e` (spec `zz-screenshots.spec.ts`), com dados fictícios da BD de teste, em 1440×900, 1920×1080, 390×844 e 360×800.
