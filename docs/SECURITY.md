# Segurança PM2.0

## Controlos implementados

| Área                   | Controlo                                                                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autenticação           | Sessão opaca (256 bits) em cookie `pm2_session` **httpOnly, SameSite=Lax, Secure em produção**; apenas o hash SHA-256 é guardado; expiração 30 dias e inactividade 7 dias; revogação individual e total (reset de password revoga todas)                              |
| Passwords              | Argon2id (m=19 MiB, t=2, p=1); mínimo 10 caracteres com letras e números; bloqueio 15 min após 5 falhas; respostas e tempos iguais para e-mail inexistente                                                                                                            |
| MFA                    | TOTP RFC 6238 (testado com vectores oficiais), anti-replay (cada código aceite uma só vez) e reconfirmação a cada 12 h na administração; obrigatório para qualquer papel interno (`PermissionGuard` exige MFA activo e verificado na sessão); segredo cifrado AES-GCM |
| Autorização            | RBAC interno no servidor (6 papéis, 26 permissões); multi-tenancy por `OrgGuard` (membership activa verificada; `x-org-id` nunca aceite sem verificação); todas as consultas filtram por organização (testes IDOR)                                                    |
| CSRF                   | Double-submit (`pm2_csrf` + cabeçalho `x-csrf-token`, comparação em tempo constante) em todos os métodos que alteram estado; webhooks isolados                                                                                                                        |
| Rate limiting          | Global 300/min/IP; login 10/min; registo/reset 5/min; webhook 120/min                                                                                                                                                                                                 |
| Cabeçalhos             | Helmet na API (CSP `default-src 'none'`), CSP/X-Frame-Options/nosniff/Referrer-Policy/Permissions-Policy no Next.js; `x-powered-by` desligado                                                                                                                         |
| CORS                   | Apenas `FRONTEND_URL` (mesmo domínio por defeito)                                                                                                                                                                                                                     |
| Injecção SQL           | Prisma parametrizado; raw SQL só com template tags parametrizadas                                                                                                                                                                                                     |
| XSS                    | React escapa por defeito; sem `dangerouslySetInnerHTML`; CSV com protecção contra _formula injection_                                                                                                                                                                 |
| Uploads                | Validação por magic bytes (JPG/PNG/WEBP/MP4/MOV), limites de tamanho e dimensões, nomes gerados pelo servidor, armazenamento privado fora de pastas públicas, servido só a membros da organização (`nosniff`), S3 com URLs assinadas ≤ 15 min                         |
| SSRF                   | `assertSafeImportUrl`: só https, sem IP literal, localhost, `.local/.internal`, portas não-standard ou credenciais                                                                                                                                                    |
| Segredos               | Tokens OAuth/MFA cifrados AES-256-GCM com AAD por registo e versão de chave; chave fora da BD; `.env*` ignorados; scanner no CI (script + gitleaks); logs e payloads persistidos sanitizados (tokens, segredos e telefones mascarados)                                |
| Configuração           | Arranque falha em produção com segredos fracos, provedores fake/mock, `THROTTLE_DISABLED`, ou combinações inseguras de flags                                                                                                                                          |
| Integridade financeira | Ledger imutável (triggers), CHECKs, idempotência, locking, ajustes acima de 100.000 Kz com 4 olhos, sem edição directa de saldos                                                                                                                                      |
| Auditoria              | `audit_logs` imutável (UPDATE/DELETE bloqueados por trigger)                                                                                                                                                                                                          |
| Publicação             | Interruptor global/por fornecedor; flags de ambiente; revalidação imediatamente antes de escrever e antes de activar; criação em PAUSED                                                                                                                               |

## Modelo de ameaças (resumo)

| Ameaça                                  | Mitigação                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Crédito fraudulento via webhook forjado | Corpo ignorado; crédito só após consulta servidor-servidor com validação de valor/ID/moeda      |
| Double spend por pedidos concorrentes   | Lock da carteira + CHECK + idempotência (testado)                                               |
| Cliente publica sem aprovação           | Nenhuma rota de cliente cria objectos externos; worker exige aprovação válida da versão exacta  |
| Alteração após aprovação                | Versões imutáveis; nova submissão invalida aprovações; diferenças materiais destacadas ao admin |
| Acesso a dados de outra empresa         | OrgGuard + filtros por organização (testes API e E2E)                                           |
| Roubo de sessão                         | httpOnly, SameSite, Secure, revogação, sessões visíveis ao utilizador                           |
| Comprometimento de conta interna        | MFA obrigatório; papéis mínimos; reset de papéis exige novo MFA                                 |
| Token Meta exposto                      | Nunca enviado ao frontend; cifrado; `appsecret_proof`                                           |
| Execução de ficheiros carregados        | Sem caminhos do cliente; magic bytes; fora de pastas públicas; `nosniff`                        |

## Resposta a incidentes

**Token Meta do System User comprometido**: (1) Admin → Integrações → bloquear `META` (interruptor) e, se necessário, _Pausar campanhas em veiculação_; (2) em Business Settings → System users, revogar/gerar novo token; (3) actualizar `META_SYSTEM_USER_TOKEN` no ficheiro protegido e `pm2 reload`; (4) rever _Activity log_ do Business Portfolio e `audit_logs`; (5) desbloquear.
**Token OAuth de cliente**: desconectar a integração na organização (apaga o token cifrado) e pedir ao cliente para remover a app nas definições de negócio.
**Credenciais AppyPay**: rodar no portal, actualizar ficheiro, `pm2 reload`, reconciliar pagamentos das últimas 72 h no painel financeiro.
**Chave de cifra (`TOKEN_ENCRYPTION_KEY`)**: (1) gerar nova chave (`openssl rand -base64 32`); (2) mover a actual para `TOKEN_ENCRYPTION_KEY_PREVIOUS` e definir a nova em `TOKEN_ENCRYPTION_KEY`; (3) `pm2 reload`. Cada registo cifrado leva o identificador da chave usada (impressão digital), por isso a anterior continua a decifrar os registos antigos. (4) Re-cifrar ou reconectar as credenciais (`needsRotation` identifica-as). (5) Retirar a anterior. Um registo cuja chave já não existe falha de forma explícita. Corrigido na auditoria de 2026-12-02, com teste de rotação real.
**`AUTH_SECRET`/sessões**: revogar todas as sessões (`UPDATE sessions SET revoked_at = NOW()` executado por DBA com auditoria) e rodar o segredo.
**Fuga de dados**: isolar (interruptor + manutenção NGINX), preservar logs, avaliar âmbito, notificar responsáveis e, conforme a lei angolana, a Agência de Protecção de Dados e os titulares.

## Protecção de dados (Angola)

Enquadramento a validar por jurista antes do lançamento: **Lei n.º 22/11 (Protecção de Dados Pessoais)**, Lei n.º 23/11 (comunicações electrónicas e serviços da sociedade da informação), orientações da **APD**; eventual notificação/autorização de tratamentos e de transferências internacionais (Meta/AppyPay/S3). Implementado: minimização (sem dados de cartões; telefones mascarados nos registos), consentimento de termos no registo, exportação/eliminação via pedido de suporte, retenção de registos financeiros/auditoria, segmentação sem dados sensíveis. **Pendente de validação legal/fiscal**: textos definitivos de termos e privacidade, regime da carteira pré-paga (não é conta bancária; sem transferências), obrigações de faturação certificada (AGT) e IVA sobre a taxa de serviço, publicidade regulada (saúde, imobiliário, financeiro).
