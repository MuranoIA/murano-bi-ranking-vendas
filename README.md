# Ranking de vendas — Murano

Sistema próprio do Ranking (`ranking.muranoprofessional.com.br`, Vercel). Saiu de
dentro do Pulse em 14/10/2026 (Café Code, demanda #1 do VendasPro).

| caminho | o que é |
|---|---|
| `/` | painel das TVs — o mesmo `public/index.html` estático de antes (aceita `?dia=AAAA-MM-DD`) |
| `/controle` | as 7 abas que moravam no Pulse: Ao vivo, Por dia, Minha foto, Filiais, Metas, TVs, Música |
| `/api/*` | as rotas que o Pulse tinha (`/api/ranking/*`, `/api/meta`, `/api/foto`) |
| `/auth/hub-sso` | entrada vinda do hub |

## Login: sempre o do hub

A tela abre em iframe no hub (módulo Ranking), no Pulse e no VendasPro. Sem
sessão, `/controle` manda o quadro para `app.muranoprofessional.com.br/ranking/sso`,
que confere o login do hub e devolve um passe assinado (HMAC, 60 s) para
`/auth/hub-sso`. O papel vem da tabela `acesso` do banco do CRM: **admin lá é
admin aqui** (Por dia, Filiais, Metas, TVs, Música); a carteira diz de quem é a
"Minha foto". A sessão é um cookie assinado de 8 h (`rk_sessao`, SameSite=None,
Partitioned).

## Quem vê qual filial

O admin do hub define em `/ranking/admin` (tabela `rk_papel`, migration 0189 do
murano-app) quem é supervisor ou vendedor de Belém ou do Maranhão. No SSO a
filial entra na sessão (`lib/escopo.ts`) e as rotas recortam por ela:
supervisor de filial ganha "Por dia" e "Filiais" só da filial; vendedor, o ao
vivo da filial e a foto. **Só o super admin vê as duas filiais.** O super admin
configura tudo isso na aba **Acessos** do próprio Ranking (supervisor/vendedor
gravam em `rk_papel`, super admin em bi_config `ranking_super_admins`; o Romulo
é fixo). Quem não é super admin e não tem papel não vê filial nenhuma. A cada abertura de
`/controle` o acesso é conferido de novo, então trocar a filial no hub vale na hora. O
"Abrir o ranking" passa `?filiais=` ao painel. O painel das TVs e a edge
function continuam públicos (as TVs não têm login).

## Variáveis (Vercel)

| nome | valor |
|---|---|
| `SUPABASE_URL` | banco do CRM (`https://wtunzezigncwjpcqsfzk.supabase.co`) — o mesmo do Pulse |
| `SUPABASE_SERVICE_ROLE_KEY` | a mesma do Pulse |
| `RANKING_HUB_SSO_SECRET` | segredo compartilhado com o hub (igual nas duas Vercel) |
| `RANKING_SESSAO_SECRET` | opcional; assina o cookie (sem ele, usa o de cima) |
| `HUB_URL` | opcional; padrão `https://app.muranoprofessional.com.br` |

Os dados não mudaram de lugar: `bi_config`, `bi_fotos_ranking`, os buckets
`ranking-fotos`/`ranking-musica` e a edge function `bi-ranking-vendas` seguem no
banco do CRM.

## Rodar local

```bash
npm install
npm run dev   # http://localhost:3200 (painel) e /controle
```

## Duplas juntas (demanda #13, 04/12/2026)

As **duplas manuais do Pulse** (`dupla_manual`, "Montar as duplas", §244 do murano-crm) aparecem
numa linha só no painel das TVs: as duas fotos lado a lado (com a parte de cada um em cima da
foto), a soma do líquido das duas e a posição por essa soma. Quem não está em dupla continua igual.

- **Interruptor:** `ranking_duplas` em Pulse › Admin (novo) › Dev › Interruptores
  (`crm_config.interruptores`). Desligado: nada muda (as tabelas nem são lidas). "Só para mim": só o
  painel aberto com `?duplas=1` (o "Abrir o ranking" do dono já leva). "Para todos": as TVs e todo
  mundo; `?duplas=0` força o individual.
- **Ponte dupla → ranking:** e-mail → carteira em `acesso` → RCA em `vw_carteira_rca`; no
  faturamento o RCA do pedido é o `codusr`. Lógica pura em `lib/duplas.ts` (testes: `npm test`).
- `/api/painel` manda `rankingDuplas` À PARTE; `ranking` por pessoa não muda. A comemoração
  continua com quem vendeu (decisão do dono), com a posição da linha em que a pessoa aparece.
  A meta do mês da dupla é a soma das metas individuais.
- A edge function antiga (a volta do painel quando esta rota falha) não conhece as duplas: o
  painel cai no individual. O ranking dentro do Chat V2 Desktop do Pulse (§138) segue individual.
