# Skill da Alexa "Simone Salgados": anotar pedidos por voz

Você fala com a Alexa e o pedido aparece no app, já descontando do estoque:

> **"Alexa, pede pra Simone Salgados anotar cem sortidos pra Ana hoje às quatro da tarde"**
> Alexa: *"Confirmando: 100 sortidos, 25 de cada: coxinha, kibe, presunto e queijo e rissoles de queijo, pra Ana, hoje às 16 horas. Posso anotar?"*
> **"Sim"**
> Alexa: *"Anotado! 100 salgados pra Ana, hoje às 16 horas."*

Também dá para abrir primeiro e falar depois: **"Alexa, abre Simone Salgados"**.

## Como funciona

1. A Alexa entende a quantidade, o tipo (sortidos ou um sabor), o cliente, o dia e o horário.
2. A Alexa manda a fala para o próprio app, no endereço `https://salgados-delivery.simone-salgados.workers.dev/alexa`. O app confere que a chamada veio mesmo da Alexa (assinatura digital da Amazon e ID da skill) e:
   - divide os **sortidos** pela mesma regra do app: entre os 4 primeiros sabores (em ordem alfabética) que tenham estoque. 100 vira 25 de cada; 50 vira 13/13/12/12; qualquer total é aceito;
   - acha o **sabor** mesmo falando só parte do nome ("risoles" vira Rissoles de Queijo). Se a parte servir para dois sabores, como "queijo", pergunta qual;
   - corrige o **nome do cliente** comparando com os nomes que já existem no app ("Simoni" vira "Simone");
   - confere estoque e horário (pelo menos 5 minutos no futuro). Se faltar dia, usa hoje. "Às 4" sem dizer "da tarde" vira 16h.
3. A Alexa lê o resumo e pergunta se pode anotar. **Nada é gravado antes do "sim".**
4. Com o "sim", o pedido entra no app com aviso de 30 minutos (ajustável com `ALEXA_ANTECEDENCIA_MINUTOS` em `[vars]` no `backend/wrangler.toml`).

Se algo estiver errado (sabor que não existe, estoque insuficiente, horário que já passou, dois clientes com o mesmo nome), a Alexa pergunta só aquele dado de novo.

> **Por que a skill roda no app:** desde 8 de dezembro de 2026 a Amazon não deixa mais criar skills "Alexa-hosted". Em vez de manter uma conta na AWS, o código da skill roda no mesmo Cloudflare Worker do app.

## Arquivos

| Arquivo | O que é |
|---|---|
| `interactionModels/custom/pt-BR.json` | Modelo de interação (cole no JSON Editor do console) |
| `backend/src/skill/handlers.js` | O que a Alexa responde em cada fala |
| `backend/src/skill/verificacao.js` | Confere que a chamada veio da Alexa e é desta skill |
| `backend/src/routes/skill.js` | Rota `POST /alexa` do Worker |
| `backend/services/pedidoAlexa.js` e `pedidoVoz.js` | Prévia e gravação do pedido (sortidos, sabores, nomes, datas) |

---

## Passo a passo

### 1. Criar a skill

1. Acesse <https://developer.amazon.com/alexa/console/ask> com a conta Amazon **do Echo onde a skill vai ser usada** (veja o passo 6).
2. **Create Skill**:
   - **Name:** `Simone Salgados`
   - **Primary locale:** `Portuguese (BR)`
   - **Type of experience:** `Other` → **Model:** `Custom`
   - **Hosting service:** `Provision your own` (a opção "Alexa-hosted" não serve mais)
   - **Template:** `Start from Scratch`
3. Clique em **Create Skill** e espere abrir a tela da skill.

### 2. Cadastrar o ID da skill no app

O app só aceita chamadas da sua skill, então ele precisa saber o ID dela.

1. Copie o ID: na lista de skills do console, clique em **Copy Skill ID** abaixo do nome; ou, dentro da skill, **Build** → **Endpoint**, campo **Your Skill ID**. Ele começa com `amzn1.ask.skill.`.
2. Em `backend/wrangler.toml`, na seção `[vars]`, troque a linha comentada por:
   ```toml
   ALEXA_SKILL_ID = "amzn1.ask.skill.o-id-que-voce-copiou"
   ```
3. Publique: na pasta `backend`, `npm run cf:deploy`.

O ID não é segredo, pode ficar no git. Quem protege a rota é a assinatura da Alexa.

Para conferir: `curl -X POST https://salgados-delivery.simone-salgados.workers.dev/alexa` deve responder `400` (`Requisição não verificada`). Se responder `503`, o ID ainda não chegou ao Worker.

### 3. Colar o modelo de interação

1. Aba **Build** → **Interaction Model** → **JSON Editor**.
2. Apague tudo e cole o conteúdo de `interactionModels/custom/pt-BR.json`.
3. **Save** e depois **Build skill**. Espere a mensagem de sucesso.
4. Confira em **Invocations** → **Skill Invocation Name**: deve estar `simone salgados`.

### 4. Apontar a skill para o app

1. Aba **Build** → **Endpoint**.
2. Marque **HTTPS**.
3. Em **Default Region**, cole: `https://salgados-delivery.simone-salgados.workers.dev/alexa`
4. No seletor de certificado logo abaixo, escolha **My development endpoint is a sub-domain of a domain that has a wildcard certificate from a certificate authority**. O certificado do `workers.dev` é curinga (`*.simone-salgados.workers.dev`); com a opção "trusted certificate authority" a Amazon recusa a conexão e a chamada nem chega ao app.
5. **Save**.

### 5. Testar no console

1. Aba **Test** → troque **Off** para **Development**.
2. Digite ou fale:
   - `abre simone salgados`
   - `pede pra simone salgados anotar cem sortidos pra teste amanhã às quatro da tarde`
3. A Alexa lê o resumo e pergunta "Posso anotar?". **Responder "sim" grava um pedido de verdade e desconta do estoque.** Para testar sem gravar, responda "não". Se gravar um pedido de teste, apague no app: o estoque volta.

Logs: na pasta `backend`, `npm run cf:logs` (ou no painel da Cloudflare, aba **Observability**). Cada fala aparece como `Pedido da Alexa: {...}`, com o que a Alexa entendeu. Chamadas recusadas aparecem como `Requisição recusada em /alexa:` seguido do motivo.

### 6. Usar no Echo

- Uma skill em desenvolvimento funciona nos aparelhos da **mesma conta Amazon** usada no console. Não precisa publicar.
- Se o Echo estiver em **outra conta**: aba **Distribution**, preencha os campos obrigatórios (nome, descrições e ícones simples bastam), depois **Availability** → **Beta Test** → adicione o e-mail da outra conta. Chega um convite por e-mail para ativar a skill.

---

## Frases que funcionam

- "Alexa, pede pra Simone Salgados anotar **100 sortidos** pra **Ana** **hoje** às **16 horas**"
- "Alexa, pede pra Simone Salgados anotar **50 risoles** pra **Ana** **amanhã** ao **meio-dia**"
- "Alexa, abre Simone Salgados" → "**Ana quer 200 sortidos sexta às 3 da tarde**"
- "Alexa, pede pra Simone Salgados **anotar um pedido**" (a Alexa pergunta cada dado)

Se a Alexa não reconhecer "pede pra", use "peça para" ou "abre".

## Nome do cliente mal reconhecido

São quatro proteções em camadas:

1. **Lista no modelo**: o tipo `NOME_CLIENTE` (em **Build → Slot Types**) ajuda a Alexa a reconhecer os nomes já na primeira frase. Para preencher com os clientes reais do app (repita de vez em quando), use o `ALEXA_API_TOKEN` do Worker (neste computador ele está em `backend/.dev.vars`):

   ```bash
   curl -s -H "Authorization: Bearer SEU_TOKEN" https://salgados-delivery.simone-salgados.workers.dev/api/alexa/catalogo \
     | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify(JSON.parse(s).clientes.map((n,i)=>({id:'CLIENTE_'+(i+1),name:{value:n}})),null,2)))"
   ```

   Cole o resultado no lugar de `values` do tipo `NOME_CLIENTE` no JSON Editor do console, depois **Save** e **Build skill**. Não precisa salvar essa lista no repositório. Do mesmo jeito, ajuste os sabores e sinônimos em `TIPO_SALGADO` se o estoque mudar.
2. **Lista dinâmica**: a cada conversa a skill envia à Alexa os sabores e os clientes mais recentes do app (dynamic entities, até 100 nomes).
3. **Correção no app**: o servidor compara o que foi ouvido com todos os nomes já usados (ignorando acentos e pequenos erros). Se houver dois parecidos, a Alexa pergunta: *"Você quis dizer Simone Souza ou Simone Lima?"*. Se for um nome novo, ela avisa *"primeiro pedido com esse nome"*.
4. **Confirmação**: a Alexa sempre lê o nome final antes de gravar. Se estiver errado, diga **"não"** e fale o pedido de novo com o **nome completo**.

## Problemas comuns

| A Alexa diz / acontece | Causa e solução |
|---|---|
| "Não foi possível acessar a Skill solicitada" e nenhuma linha nos logs | Opção de certificado errada no passo 4: tem que ser a de **wildcard certificate**. No Device Log da aba Test aparece `SkillDebugger.CaptureError` com `SKILL_ENDPOINT_ERROR`. |
| "There was a problem with the requested skill's response" logo ao abrir | Veja os logs (`npm run cf:logs`). Sem nenhuma linha: confira o endereço do passo 4. `Requisição recusada em /alexa: applicationId não é desta skill`: o `ALEXA_SKILL_ID` do passo 2 está errado. Resposta 503: falta o `ALEXA_SKILL_ID`. |
| O mesmo erro só quando a skill abre ou pergunta algo de novo | Desligue a lista dinâmica: `ALEXA_DYNAMIC_ENTITIES = "false"` em `[vars]` no `wrangler.toml` e `npm run cf:deploy`. A skill funciona igual, só sem a lista. |
| "Desculpe, deu um problema" | Erro dentro do app. Os logs mostram `Erro na skill:` com o detalhe. |
| "Não consegui anotar. …" | O app recusou o pedido (estoque acabou, horário passou): a frase diz o motivo. |
| A Alexa abre outra coisa | Fale devagar "Simone Salgados", ou use "Alexa, abre Simone Salgados" e depois o pedido. |

## API com token (`/api/alexa`)

As rotas `GET /api/alexa/catalogo`, `POST /api/alexa/previa` e `POST /api/alexa/pedidos` continuam no app, protegidas pelo `ALEXA_API_TOKEN` (`Authorization: Bearer`). A skill não usa essas rotas; elas servem para testes com `curl` (a prévia não grava nada) e para outras integrações.
