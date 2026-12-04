# Identidade visual Puro Marketing — regras de aplicação

Fonte: `Paleta_de_Cores_PM.pdf`, logótipos oficiais (azul e branco) e capturas da versão anterior (login, registo, dashboard). O site antigo `puro-marketing.com` não estava acessível a partir do ambiente de desenvolvimento (proxy 403); a reprodução baseou-se nas capturas fornecidas.

## 1. Paleta oficial (exclusiva)

| Token            | Cor       | Uso principal                                                     |
| ---------------- | --------- | ----------------------------------------------------------------- |
| `--pm-primary`   | `#212F98` | Azul principal: acções, item activo, gráficos, cartão IA          |
| `--pm-secondary` | `#1DA8ED` | Azul secundário: progresso, ícones de métricas, estados positivos |
| `--pm-accent`    | `#FFAF00` | Amarelo: avisos, contadores de novidades, atenção                 |
| `--pm-dark`      | `#1C2A33` | Azul escuro: texto, sobreposição do vídeo, erros                  |
| `--pm-white`     | `#FFFFFF` | Fundos de cartões, sidebar, cabeçalho                             |

Variações **apenas** por opacidade ou mistura destas cinco cores (`color-mix`). Proibido: roxo, vermelho/verde arbitrários, rosa, outros azuis. Erros não usam vermelho: fundo amarelo suave + texto azul escuro, **sempre com ícone e texto**.

Aplicação técnica: `apps/web/lib/brand-tokens.cjs` substitui toda a paleta do Tailwind; os nomes antigos (`slate`, `red`, `emerald`…) apontam para derivados da paleta. Verificação automática: `npm run brand:check` (também no CI) falha com qualquer HEX/RGB/HSL literal fora dos ficheiros de tokens, classes de cor arbitrárias ou tokens diferentes do PDF.

## 2. Logótipos

| Fundo                                    | Ficheiro                 | Componente                      |
| ---------------------------------------- | ------------------------ | ------------------------------- |
| Branco / claro (sidebar, cabeçalho)      | `/brand/logo-blue.webp`  | `<BrandLogo variant="blue" />`  |
| Azul / vídeo escurecido (login, registo) | `/brand/logo-white.webp` | `<BrandLogo variant="white" />` |

Os ficheiros são os originais convertidos para WebP sem perdas (apenas margem transparente recortada). Nunca redesenhar, distorcer, recolorir ou aplicar sombras. O componente preserva a proporção (531:455). Favicon, ícone Apple e imagem Open Graph usam o logótipo (branco sobre `#212F98`).

## 3. Tipografia

Plus Jakarta Sans (variável, auto-alojada via `@fontsource-variable/plus-jakarta-sans`), identificada visualmente nas capturas. Títulos 700–800 com tracking negativo; rótulos de formulário em maiúsculas pequenas com tracking positivo.

## 4. Autenticação

- Vídeo de fundo em ecrã inteiro (`AuthVideoBackground`): autoplay, sem som, loop, `playsInline`, `object-fit: cover`. MP4 (faststart) + WebM no desktop; MP4 960×540 no móvel; imagem estática (poster) por baixo.
- Alternativas para a imagem estática: `prefers-reduced-motion`, poupança de dados/2G, memória ≤ 1 GB, autoplay bloqueado, erro de carregamento.
- Sobreposição azul (`.auth-overlay`) derivada de `--pm-primary` e `--pm-dark` para legibilidade.
- Logótipo branco no canto superior esquerdo; texto institucional à esquerda; cartão branco arredondado à direita (desktop) ou por baixo (móvel, com scroll vertical, sem scroll horizontal).

## 5. Painel

Sidebar branca (280 px; 318 px ≥1280 px) com logótipo azul, item activo em azul suave, grupos com separador e perfil do utilizador no rodapé. Cabeçalho branco com pesquisa, organização activa, saldo disponível, carregamento, ajuda, notificações e definições. Cartões brancos com raio 20 px e sombra suave. Ícones exclusivamente Lucide; sem emojis.

## 6. Honestidade dos dados

Nenhuma métrica, percentagem ou retorno inventado: variações só quando existe período anterior com dados; retorno em Kz marcado como indisponível sem conversões mensuráveis; gasto apresentado na moeda da plataforma (ex.: USD); funcionalidades não configuradas (IA, login social, planos) aparecem desactivadas com o motivo.
