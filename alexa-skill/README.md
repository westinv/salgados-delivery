# Skill da Alexa "Simone Salgados": anotar pedidos por voz

Você fala com a Alexa e o pedido aparece no app, já descontando do estoque:

> **"Alexa, pede pra Simone Salgados anotar cem sortidos pra Ana hoje às quatro da tarde"**
> Alexa: *"Confirmando: 100 sortidos, 25 de cada: coxinha, kibe, presunto e queijo e rissoles de queijo, pra Ana, hoje às 16 horas. Posso anotar?"*
> **"Sim"**
> Alexa: *"Anotado! 100 salgados pra Ana, hoje às 16 horas."*

Também dá para abrir primeiro e falar depois: **"Alexa, abre Simone Salgados"**.

## Como funciona

1. A Alexa entende a quantidade, o tipo (sortidos ou um sabor), o cliente, o dia e o horário.
2. A skill manda esses dados para o app (`POST /api/alexa/previa`). O app:
   - divide os **sortidos** pela mesma regra do app: entre os 4 primeiros sabores (em ordem alfabética) que tenham estoque. 100 vira 25 de cada; 50 vira 13/13/12/12; qualquer total é aceito;
   - corrige o **nome do cliente** comparando com os nomes que já existem no app ("Simoni" vira "Simone");
   - confere estoque e horário (pelo menos 5 minutos no futuro). Se faltar dia, usa hoje. "Às 4" sem dizer "da tarde" vira 16h.
3. A Alexa lê o resumo e pergunta se pode anotar. **Nada é gravado antes do "sim".**
4. Com o "sim", a skill chama `POST /api/alexa/pedidos` e o pedido entra no app com aviso de 30 minutos (ajustável com `ALEXA_ANTECEDENCIA_MINUTOS` em `[vars]` no `backend/wrangler.toml`).

Se algo estiver errado (sabor que não existe, estoque insuficiente, horário que já passou, dois clientes com o mesmo nome), a Alexa pergunta só aquele dado de novo.

## Arquivos

| Arquivo | O que é |
|---|---|
| `interactionModels/custom/pt-BR.json` | Modelo de interação (cole no JSON Editor do console) |
| `lambda/index.js` | Código da skill |
| `lambda/api.js` | Chamadas ao app |
| `lambda/package.json` | Dependências da skill |
| `lambda/config.example.js` | Modelo do `config.js` (endereço do app e token) |

---

## Passo a passo

### 1. Gerar o token secreto

No terminal (qualquer pasta):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Guarde o valor: ele vai no Worker (passo 2) e na skill (passo 5).

### 2. Configurar e publicar o app (Cloudflare Workers)

O app roda no Cloudflare Workers, em `https://salgados-delivery.simone-salgados.workers.dev`. Com este código na pasta do projeto:

```bash
cd backend
npm install
npx wrangler login                        # só na primeira vez neste computador (abre o navegador)
npx wrangler secret put ALEXA_API_TOKEN   # cole o token do passo 1 quando pedir
npm run cf:deploy                         # builda o frontend e publica o Worker
```

O secret também pode ser cadastrado no painel da Cloudflare: **Workers & Pages** → **salgados-delivery** → **Settings** → **Variables and Secrets** → **Add**, com tipo **Secret**. O código novo continua sendo publicado pelo `npm run cf:deploy`.

> Esta versão também **fecha a API do app**: todas as rotas passam a exigir login. Se o app estiver aberto no celular durante o deploy e der erro, é só recarregar a página. Quem já estava logado continua logado.

O Worker não "dorme" como o plano grátis do Render, então não precisa de cronjob externo para manter o app acordado.

### 3. Conferir o servidor

Troque `SEU_TOKEN` pelo token do passo 1:

```bash
curl -H "Authorization: Bearer SEU_TOKEN" https://salgados-delivery.simone-salgados.workers.dev/api/alexa/catalogo
```

Deve aparecer algo como `{"sabores":["Coxinha","Kibe","Presunto e Queijo","Rissoles de Queijo"],"clientes":[...]}`.

### 4. Criar a skill no Alexa Developer Console

1. Acesse <https://developer.amazon.com/alexa/console/ask> com a conta Amazon **do Echo onde a skill vai ser usada** (veja o passo 7).
2. **Create Skill**:
   - **Name:** `Simone Salgados`
   - **Primary locale:** `Portuguese (BR)`
   - **Type of experience:** `Other` → **Model:** `Custom`
   - **Hosting service:** `Alexa-hosted (Node.js)` (qualquer região)
   - **Template:** `Start from Scratch`
3. Clique em **Create Skill** e espere a criação terminar (cerca de 1 minuto).

### 5. Colar o modelo e o código

**Modelo de interação**

1. Aba **Build** → **Interaction Model** → **JSON Editor**.
2. Apague tudo e cole o conteúdo de `interactionModels/custom/pt-BR.json`.
3. **Save** e depois **Build skill**. Espere a mensagem de sucesso.

**Código**

Na aba **Code**, dentro da pasta `lambda`:

1. `index.js`: apague tudo e cole o conteúdo de `lambda/index.js`.
2. `package.json`: apague tudo e cole o conteúdo de `lambda/package.json`.
3. Crie `api.js` (**New File** → `lambda/api.js`) e cole o conteúdo de `lambda/api.js`.
4. Crie `config.js` (**New File** → `lambda/config.js`), cole o conteúdo de `lambda/config.example.js` e preencha:
   - `APP_URL`: `https://salgados-delivery.simone-salgados.workers.dev` (sem barra no final)
   - `ALEXA_API_TOKEN`: o mesmo token do passo 1
5. **Save** e depois **Deploy**. Espere terminar.

> O `config.js` fica só no console da Alexa (visível apenas para a sua conta de desenvolvedor). Ele não está no repositório de propósito: tem o token.

### 6. Testar no console

1. Aba **Test** → troque **Off** para **Development**.
2. Digite ou fale:
   - `abre simone salgados`
   - `pede pra simone salgados anotar cem sortidos pra ana amanhã às quatro da tarde`
   - responda `sim`
3. Confira no app: o pedido aparece na agenda e o estoque foi descontado.

Para ver os logs da skill: aba **Code** → botão **CloudWatch Logs**. Cada pedido aparece como `Pedido da Alexa: {...}`, com o que a Alexa entendeu.

### 7. Usar no Echo

- Uma skill em desenvolvimento funciona nos aparelhos da **mesma conta Amazon** usada no console. Não precisa publicar nem ativar nada.
- Se o Echo da sua mãe estiver em **outra conta**: aba **Distribution**, preencha os campos obrigatórios (nome, descrições e ícones simples bastam), depois **Availability** → **Beta Test** → adicione o e-mail da conta dela. Ela recebe um convite por e-mail para ativar a skill.

---

## Frases que funcionam

- "Alexa, pede pra Simone Salgados anotar **100 sortidos** pra **Ana** **hoje** às **16 horas**"
- "Alexa, pede pra Simone Salgados anotar **50 coxinhas** pra **Ana** **amanhã** ao **meio-dia**"
- "Alexa, abre Simone Salgados" → "**Ana quer 200 sortidos sexta às 3 da tarde**"
- "Alexa, pede pra Simone Salgados **anotar um pedido**" (a Alexa pergunta cada dado)

Se a Alexa não reconhecer "pede pra", use "peça para" ou "abre".

## Nome do cliente mal reconhecido

São quatro proteções em camadas:

1. **Lista no modelo**: o tipo `NOME_CLIENTE` (em **Build → Slot Types**) ajuda a Alexa a reconhecer os nomes já na primeira frase. Para preencher com os clientes reais do app (repita de vez em quando):

   ```bash
   curl -s -H "Authorization: Bearer SEU_TOKEN" https://salgados-delivery.simone-salgados.workers.dev/api/alexa/catalogo \
     | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify(JSON.parse(s).clientes.map((n,i)=>({id:'CLIENTE_'+(i+1),name:{value:n}})),null,2)))"
   ```

   Cole o resultado no lugar de `values` do tipo `NOME_CLIENTE` no JSON Editor, depois **Save** e **Build skill**. Do mesmo jeito, ajuste os sabores e sinônimos em `TIPO_SALGADO` se o estoque mudar. Falar só parte do nome também funciona ("risoles" acha "Rissoles de Queijo"); se a parte servir para dois sabores, como "queijo", a Alexa pergunta qual.
2. **Lista dinâmica**: a cada conversa a skill envia à Alexa os clientes e sabores atuais do app (dynamic entities, até 100 nomes).
3. **Correção no app**: o servidor compara o que foi ouvido com os nomes já usados (ignorando acentos e pequenos erros). Se houver dois parecidos, a Alexa pergunta: *"Você quis dizer Simone Souza ou Simone Lima?"*. Se for um nome novo, ela avisa *"primeiro pedido com esse nome"*.
4. **Confirmação**: a Alexa sempre lê o nome final antes de gravar. Se estiver errado, diga **"não"** e fale o pedido de novo com o **nome completo**.

## Problemas comuns

| A Alexa diz / acontece | Causa e solução |
|---|---|
| "O app recusou o acesso…" | O token do `config.js` está diferente do secret `ALEXA_API_TOKEN` do Worker. |
| "A integração com a Alexa está desligada no app…" | Falta cadastrar o secret `ALEXA_API_TOKEN` no Worker (passo 2). |
| "O app está acordando…" | O app demorou mais de 6 segundos para responder (raro no Worker; pode ser lentidão no banco). Tente de novo. Os logs ficam em `npm run cf:logs` ou no painel, aba **Observability**. |
| "A skill ainda não foi configurada…" | Falta o `lambda/config.js` no console (passo 5). |
| "There was a problem with the requested skill's response" ao abrir a skill ou quando ela pergunta algo de novo | Troque `USAR_DYNAMIC_ENTITIES` para `false` no `config.js` e faça **Deploy**. A skill funciona igual, só sem a lista dinâmica. |
| "Não tive resposta do app. Confira no app…" | O pedido pode ou não ter sido gravado: confira no app antes de repetir, para não duplicar. |
| A Alexa abre outra coisa | Fale devagar "Simone Salgados", ou use "Alexa, abre Simone Salgados" e depois o pedido. |
