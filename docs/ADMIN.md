# Guia da administração (equipa Puro Marketing)

Acesso: `/admin`. Todos os papéis internos exigem **MFA** (configurado no primeiro acesso). Primeiro Super Administrador: `ADMIN_EMAIL=… ADMIN_NAME="…" ADMIN_PASSWORD_FILE=/caminho/protegido npm run bootstrap-admin -w packages/database` (apague o ficheiro depois).

| Papel               | Pode                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Super Administrador | tudo                                                                                                              |
| Gestor de Tráfego   | fila, aprovar/rejeitar/pedir alterações, pausar/retomar, reprocessar, contas publicitárias, públicos              |
| Financeiro          | ledger, cobranças, reconciliação, ajustes (e aprovação de ajustes de outro utilizador), cotações, regras de taxas |
| Designer            | ver fila, criativos                                                                                               |
| Suporte             | ver fila e negócios, gerir pedidos de suporte                                                                     |
| Direcção            | leitura executiva (indicadores, financeiro, contas, auditoria)                                                    |

## Operação diária

1. **Indicadores**: pendentes, activas, intervenções, receita PM2.0 (taxas) separada da mídia, reservas, gasto externo real.
2. **Fila de campanhas** → _Avaliar_: criativo, texto, destino, objectivo, orçamento, reserva/pagamento, público técnico gerado (template e versão), conta publicitária e lista de validações. Diferenças face à versão anteriormente avaliada aparecem destacadas. **Aprovar** (válido só para a versão e reserva actuais) cria uma única tarefa de publicação; **Pedir alterações**/**Rejeitar** exigem motivo visível ao cliente; notas internas ficam privadas.
3. **Contas publicitárias**: importar contas Meta (System User), ver moeda/fuso/estado/saúde, **mapear** cada organização à sua conta (uma conta não pode ser partilhada entre anunciantes).
4. **Filas e intervenções**: jobs `NEEDS_INTERVENTION` com o erro; depois de corrigir, _Reprocessar publicação_ na campanha (retoma sem duplicar objectos).
5. **Financeiro**: reconciliação (deriva de caches, lançamentos desequilibrados, pagamentos divergentes/antigos), re-verificação de cobranças, ajustes auditados, cotações (fonte e validade obrigatórias), novas versões de regras de taxas, exportação do ledger.
6. **Públicos**: 62 templates versionados; testar (pré-visualização técnica), criar nova versão, publicar, arquivar. Campanhas guardam a versão usada.
7. **Integrações e interruptores**: estado honesto de cada integração (testada em mock / configurada não verificada / bloqueada / não disponível), flags de ambiente, URLs para portais; interruptor global/por fornecedor para **novas** publicações e, separadamente, _pausar campanhas em veiculação_ (confirmação escrita "PAUSAR TODAS").
8. **Utilizadores**: atribuir papéis (exige novo MFA na sessão do utilizador), suspender. **Negócios**: verificar, suspender, ver saldos. **Auditoria**: registo imutável.

Liquidação e devoluções (FIN-3): quando a campanha termina, é cancelada ou rejeitada, o worker espera o prazo de reporte (Admin → Financeiro → Política de devoluções, 24 h por omissão), faz uma leitura final do gasto e aplica a política contratada no ledger (mídia consumida até ao gasto reconciliado, taxa conforme o cenário, resto devolvido). O financeiro pode executar uma liquidação pendente na ficha da campanha (mesmas regras, nunca antes da reconciliação). Para cancelar uma campanha já publicada, a administração usa Cancelar (pausa na plataforma primeiro); a opção «Falha técnica da PM2.0» só aparece quando há registo de falha de publicação.
