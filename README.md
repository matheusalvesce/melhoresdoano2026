# Melhores do Ano Carlo Acutis 2026

Premiação interativa entre amigos: os participantes votam pelo celular e o apresentador comanda a cerimônia (preto e dourado, suspense, confete) pelo computador ligado ao projetor.

## Arquitetura

```
Celulares (/)  ──────────►  Supabase (anon key + RLS)  ◄──── Telão (/ceremony)
  login anônimo              Database · Storage · Realtime        só leitura
  indicar / votar                      ▲
                                       │ service_role (somente no servidor)
Apresentador (/admin) ──► /api/admin (Vercel Function, valida PIN) ──┘
```

| Rota | Quem usa | O que faz |
|---|---|---|
| `/` | participantes | entra só com o nome, indica, envia fotos, vota |
| `/admin` | apresentador (PIN) | categorias, moderação, etapas, apuração, controle da cerimônia |
| `/ceremony` | projetor | tela cinematográfica; obedece ao painel em tempo real |

**Segurança**

- Participantes usam *login anônimo* do Supabase: cada navegador recebe um `auth.uid()` próprio (sem e-mail/senha). O nome é só rótulo; a identidade da sessão é o `uid`.
- Voto único: `UNIQUE (category_id, participant_id)` no banco, mais um trigger que exige votação aberta e opção válida. Reconectar ou atualizar a página não permite votar de novo.
- Cada participante só enxerga o **próprio** voto. Contagens e resultados só existem no servidor (`/api/admin`) e só chegam ao telão quando você aciona “Revelar”.
- O PIN é conferido no servidor (`ADMIN_PIN`); a API devolve um token assinado de 12 h. Sem token, nenhuma operação privilegiada funciona, mesmo que alguém mexa na interface.
- A `service_role` fica só em variáveis de ambiente do servidor (sem prefixo `VITE_`).
- Fotos: upload só dentro da pasta do próprio participante, máx. 10 MB, apenas imagens; o app reduz para ~1600 px antes de enviar.

**Fluxo de cada categoria** (você controla cada passo): `Aguardando → Indicações abertas → Indicações encerradas → Votação aberta → Votação encerrada → Aguardando revelação (apurado) → Vencedor revelado`.
Durante as indicações não há votação. Indicações parecidas (ex.: “Chico” / “chico” / “Chiko”) são barradas (idênticas) ou ficam **em análise** para você aprovar, unir ou rejeitar. Empate: nada é escolhido automaticamente, o painel exige que você decida antes de revelar.

## Arquivos

```
supabase/schema.sql      tabelas, RLS, triggers, bucket de fotos, realtime
api/admin.js             API do apresentador (PIN, categorias, apuração, cerimônia)
src/App.jsx              roteamento (/, /admin, /ceremony)
src/participant/         área dos participantes
src/admin/Admin.jsx      painel do apresentador
src/ceremony/Ceremony.jsx telão (abertura, categoria, suspense, revelação, confete)
src/styles.css           tema preto e dourado
vercel.json              rewrites para o app de página única
.env.example             variáveis necessárias
```

## Configuração passo a passo

### 1) Criar o projeto no Supabase
1. Acesse <https://supabase.com> → **New project** (guarde a senha do banco).
2. Menu **SQL Editor → New query**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**. Isso cria as tabelas, as regras de segurança, o bucket `photos` (Storage) e liga o Realtime.
3. **Authentication → Sign In / Providers** (ou *Settings*) → ative **Allow anonymous sign-ins**. *Sem isso ninguém consegue entrar.*
4. Confira em **Storage** se existe o bucket `photos` (público).
5. Pegue as chaves em **Project Settings → API**:
   - **Project URL** → `VITE_SUPABASE_URL` e `SUPABASE_URL`
   - **anon public** → `VITE_SUPABASE_ANON_KEY`
   - **service_role** (clique em *Reveal*) → `SUPABASE_SERVICE_ROLE_KEY` — **secreta, nunca compartilhe**.

### 2) Rodar localmente (opcional)
```bash
npm install
cp .env.example .env      # preencha os valores
npx vercel dev            # roda o site E a API /api/admin juntos
```
(`npm run dev` sobe só o front; o painel precisa da API, por isso use `vercel dev`.)

### 3) Publicar na Vercel
1. Suba a pasta para um repositório no GitHub.
2. Em <https://vercel.com> → **Add New → Project** → importe o repositório (preset **Vite**, detectado sozinho).
3. Em **Environment Variables**, cadastre:

| Variável | Valor |
|---|---|
| `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_ANON_KEY` | chave anon |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | chave service_role |
| `ADMIN_PIN` | o PIN que você quiser |
| `ADMIN_TOKEN_SECRET` | (opcional) texto aleatório longo |

4. **Deploy**. Se mudar variáveis depois, faça *Redeploy*.

### 4) Usar na noite
1. Abra `https://SEU-SITE.vercel.app/admin`, entre com o PIN e crie as categorias.
2. Clique em **Copiar link dos participantes** e mande no grupo (o link é a raiz do site).
3. No computador do projetor, aba **Cerimônia → Abrir tela da cerimônia**, mova a janela para o projetor e clique para entrar em tela cheia (tecla **F** alterna).
4. Para cada categoria: *Abrir indicações → Encerrar indicações → Abrir votação → Encerrar votação → Apurar resultado*.
5. Na cerimônia: **Iniciar cerimônia → Apresentar categoria → “E o vencedor é…” → Revelar vencedor → Próxima categoria**.

## Dicas e limites conhecidos
- A identidade é por navegador. Se alguém limpar os dados, trocar de navegador ou abrir o link dentro do WhatsApp e depois no Chrome/Safari, vira outra sessão (e pode votar de novo). Peça para todos abrirem o link no navegador do celular e continuarem nele; você pode remover participantes duplicados na aba **Participantes**.
- O telão atualiza por Realtime e também consulta a cada ~2,5 s como garantia.
- Teste tudo antes da festa com 2 ou 3 celulares e uma categoria de teste (você pode excluí-la depois).
