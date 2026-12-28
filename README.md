# Salgados Delivery - Sistema de Controle de Entregas com Alexa

Sistema para agendar entregas de salgados com notificação verbal via Alexa Echo Dot.

## Funcionalidades

- Cadastro de entregas com data, horário e descrição
- Notificação verbal na Alexa X minutos antes da entrega
- Pedidos por voz: "Alexa, pede pra Simone Salgados anotar 100 sortidos pra Ana hoje às 16h" (veja [alexa-skill/README.md](alexa-skill/README.md))
- PWA que funciona no iOS como app de tela cheia
- Funciona offline (visualização)

## Requisitos

- Node.js 18+
- Conta Amazon Developer
- Dispositivo Alexa (Echo Dot, etc.)

## Configuração

### 1. Criar Security Profile na Amazon

1. Acesse: https://developer.amazon.com/loginwithamazon/console/site/lwa/overview.html
2. Clique em "Create a New Security Profile"
3. Preencha:
   - **Security Profile Name:** Salgados Delivery
   - **Security Profile Description:** App de controle de entregas
   - **Consent Privacy Notice URL:** https://seu-app.onrender.com/privacy
4. Clique "Save"

### 2. Configurar Web Settings

1. Na lista de Security Profiles, clique na engrenagem
2. Selecione "Web Settings"
3. Anote o **Client ID** e **Client Secret**
4. Em "Allowed Origins" adicione:
   - `http://localhost:3000` (desenvolvimento)
   - `https://seu-app.onrender.com` (produção)
5. Em "Allowed Return URLs" adicione:
   - `http://localhost:3000/auth/callback` (desenvolvimento)
   - `https://seu-app.onrender.com/auth/callback` (produção)

### 3. Configurar variáveis de ambiente

Copie o arquivo `.env.example` para `.env` e preencha:

```bash
cd backend
cp .env.example .env
```

Edite o `.env`:
```
AMAZON_CLIENT_ID=amzn1.application-oa2-client.xxxxx
AMAZON_CLIENT_SECRET=xxxxxx
REDIRECT_URI=http://localhost:3000/auth/callback
```

### 4. Instalar dependências e rodar

```bash
cd backend
npm install
npm start
```

Em outro terminal, para o front-end em modo desenvolvimento (com hot-reload,
proxied para a API acima):

```bash
cd frontend
npm install
npm run dev
```

Para gerar o build de produção do front-end (o `backend/server.js` serve
`frontend/dist` automaticamente):

```bash
cd frontend
npm run build
```

Acesse: http://localhost:3000 (produção) ou a URL do Vite (desenvolvimento)

## Deploy no Render.com (antigo)

O app saiu do Render e roda no Cloudflare Workers (seção abaixo). Mantido como referência e para rollback.

1. Crie uma conta em https://render.com
2. Conecte seu repositório GitHub
3. Crie um novo Web Service
4. Configure as variáveis de ambiente:
   - `AMAZON_CLIENT_ID`
   - `AMAZON_CLIENT_SECRET`
   - `REDIRECT_URI` = https://seu-app.onrender.com/auth/callback
   - `FRONTEND_URL` = https://seu-app.onrender.com
   - `ALEXA_API_TOKEN` = token secreto da skill de pedidos por voz (opcional; sem ele `/api/alexa` fica desligado)

5. Após deploy, atualize as URLs no Amazon Developer Console

## Deploy no Cloudflare Workers (produção)

O app está no ar em https://salgados-delivery.simone-salgados.workers.dev. O Worker não dorme, então dispensa o cronjob externo. O código fica em `backend/src/` (Hono); o Express continua no repositório e os testes rodam contra os dois.

Em vez de `setTimeout` em memória, um Cron Trigger roda a cada minuto e busca no banco os avisos vencidos (`src/scheduler.js`). A coluna `notificado` garante que cada aviso toca uma vez só. O frontend é servido pelos static assets do próprio Worker.

### Publicar

```bash
# 1. Migração (idempotente: só cria o que falta, mais os índices usados pelo cron)
cd backend
TURSO_DATABASE_URL=<url> TURSO_AUTH_TOKEN=<token> npm run migrate

# 2. Login na Cloudflare e secrets (cada um só precisa ser cadastrado uma vez)
npx wrangler login
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN
npx wrangler secret put ALEXA_API_TOKEN   # API /api/alexa (testes e integrações); sem ele responde 503

# 3. Deploy (builda o frontend e publica em https://salgados-delivery.<conta>.workers.dev)
npm run cf:deploy
npm run cf:logs   # logs em tempo real, inclusive das execuções do cron
```

Desenvolvimento local: crie `backend/.dev.vars` com `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (e `ALEXA_API_TOKEN`, se for testar `/api/alexa`) e rode `npm run cf:dev`. Para disparar o cron na mão, use `curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"`.

### Voltar para o Render (rollback)

O Worker e o Render usam o **mesmo banco**, e os dois disparam os avisos da Alexa. Com os dois ligados, a Alexa falaria cada aviso duas vezes. Por isso, nesta ordem:

1. No `wrangler.toml`, troque os crons por `crons = []` e rode `npm run cf:deploy` (ou exclua o Worker).
2. Reative o serviço no Render e o cronjob externo. O Express reagenda os avisos pendentes no boot.

## Autenticação da API

Todas as rotas `/api/*` e `/auth/*` exigem o token de sessão do login
(`Authorization: Bearer <token>`), exceto `POST /api/login` e
`GET /api/verificar-sessao`. As rotas `/api/alexa/*` usam outro token, o
`ALEXA_API_TOKEN`, que não abre o resto da API.

## Uso no iOS

1. Acesse o app pelo Safari
2. Toque no botão de compartilhar
3. Selecione "Adicionar à Tela de Início"
4. O app funcionará em tela cheia como um app nativo

## Estrutura do Projeto

```
salgados-delivery/
├── backend/
│   ├── server.js          # Servidor Express (serve frontend/dist em produção)
│   ├── database.js        # SQLite/Turso
│   ├── middleware/auth.js # Sessão do login e token da Alexa (regras usadas pelos dois servidores)
│   ├── services/
│   │   ├── pedidoVoz.js   # Sortidos, nomes de clientes, datas e horários falados
│   │   └── pedidoAlexa.js # Prévia e gravação dos pedidos por voz
│   ├── routes/
│   │   ├── alexa.js       # /api/alexa (pedidos por voz)
│   │   ├── auth.js        # Configuração do Voice Monkey (Alexa)
│   │   ├── entregas.js    # CRUD de entregas + agendamento de avisos
│   │   ├── estoque.js     # CRUD de estoque + log de movimentações
│   │   ├── lembretes.js   # Lembretes avulsos
│   │   └── lembretes-mensais.js  # Lembretes recorrentes mensais
│   ├── src/                # Versão Cloudflare Workers (Hono)
│   │   ├── worker.js       # Entrada: fetch + scheduled (cron)
│   │   ├── app.js          # Rotas da API
│   │   ├── middleware/auth.js # Login e token da Alexa no Hono
│   │   ├── routes/alexa.js # /api/alexa (pedidos por voz, com token)
│   │   ├── routes/skill.js # POST /alexa: endpoint HTTPS da skill da Alexa
│   │   ├── skill/          # Handlers da skill e verificação da assinatura da Alexa
│   │   ├── scheduler.js    # Avisos da Alexa e auto-conclusão (cron)
│   │   └── consultas.js    # Queries em lote (limite de subrequests)
│   ├── scripts/migrate.js  # Cria tabelas/índices no Turso
│   ├── wrangler.toml       # Config do Worker
│   └── .env                # Variáveis de ambiente
├── frontend/                # App React (Vite + TypeScript + Tailwind)
│   ├── src/
│   │   ├── screens/         # Início, Estoque, Agenda, Histórico, Lembretes, Relatórios, Configurações
│   │   ├── wizard/           # Fluxo "Novo pedido" (2 passos)
│   │   ├── components/       # Primitivos compartilhados (Chip, Stepper, BottomSheet, ...)
│   │   ├── api/client.ts     # Cliente HTTP para a API do backend
│   │   └── context/          # Auth/Data contexts (React Context)
│   ├── public/manifest.json  # PWA config
│   └── public/sw.js          # Service Worker
├── alexa-skill/             # Skill "Simone Salgados": modelo de interação e passo a passo
└── render.yaml              # Config deploy no Render (antigo)
```

## API Endpoints

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/auth/login` | Inicia login Amazon |
| GET | `/auth/callback` | Callback OAuth |
| GET | `/auth/status` | Verifica autenticação |
| GET | `/api/entregas` | Lista entregas |
| POST | `/api/entregas` | Cria entrega + lembrete |
| DELETE | `/api/entregas/:id` | Remove entrega |
| POST | `/api/entregas/:id/concluir` | Marca como entregue |
| POST | `/alexa` | Endpoint da skill da Alexa (assinatura da Amazon + `ALEXA_SKILL_ID`) |
| GET | `/api/alexa/catalogo` | Sabores e clientes (token da Alexa) |
| POST | `/api/alexa/previa` | Monta e valida um pedido falado, sem gravar (token da Alexa) |
| POST | `/api/alexa/pedidos` | Grava o pedido confirmado (token da Alexa) |

## Limitações

- A Alexa Reminders API requer uma Skill registrada para funcionar completamente
- O dispositivo Alexa deve estar online no momento do lembrete
