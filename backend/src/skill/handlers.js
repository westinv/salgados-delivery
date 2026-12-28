// skill/handlers.js - Skill "Simone Salgados": anota pedidos de salgados por voz.
//
// Roda dentro do Worker (rota POST /alexa), então usa direto as funções do app
// em vez de chamá-lo por HTTP. Fluxo: a Alexa entende os slots → servicos.previa
// monta e valida o pedido → a Alexa lê o resumo e pede confirmação →
// servicos.gravar grava.
//
// servicos = {
//   catalogo(): Promise<{ sabores, clientes }>
//   previa(slots): Promise<{ ok, pedido, fala } | { ok: false, campo, fala, catalogo }>
//   gravar(pedido): Promise<{ status, body: { fala } }>
// }
const Alexa = require("ask-sdk-core");

const SLOTS_OBRIGATORIOS = ["quantidade", "tipo", "cliente", "horario"];
const LIMITE_DYNAMIC_ENTITIES = 100; // limite da Alexa, contando sinônimos

const FALA_EXEMPLO = "cem sortidos pra Ana hoje às quatro da tarde";
const FALA_ERRO = "Desculpe, deu um problema. Pode tentar de novo?";

// ---------- utilitários ----------

// Valor do slot, preferindo o nome canônico da entity resolution
// (primeiro a lista dinâmica com os nomes do app, depois a lista fixa do modelo)
function valorSlot(slot) {
  if (!slot || !slot.value) return undefined;
  const autoridades = (slot.resolutions && slot.resolutions.resolutionsPerAuthority) || [];
  const ordenadas = autoridades
    .slice()
    .sort((a, b) => Number(b.authority.includes(".dynamic.")) - Number(a.authority.includes(".dynamic.")));
  for (const autoridade of ordenadas) {
    if (autoridade.status && autoridade.status.code === "ER_SUCCESS_MATCH" && autoridade.values && autoridade.values.length) {
      return autoridade.values[0].value.name;
    }
  }
  return slot.value;
}

function lerSlots(intent) {
  const slots = intent.slots || {};
  return {
    quantidade: valorSlot(slots.quantidade),
    tipo: valorSlot(slots.tipo),
    cliente: valorSlot(slots.cliente),
    data: valorSlot(slots.data),
    horario: valorSlot(slots.horario),
  };
}

// Cópia da intent sem o valor de um slot (para perguntar de novo)
function intentSemSlot(intent, nome) {
  const copia = JSON.parse(JSON.stringify(intent));
  if (copia.slots && copia.slots[nome]) {
    delete copia.slots[nome].value;
    delete copia.slots[nome].resolutions;
    delete copia.slots[nome].slotValue;
  }
  return copia;
}

function limparNome(nome) {
  return String(nome).replace(/[^\p{L}\p{N}' -]/gu, " ").replace(/\s+/g, " ").trim();
}

// Dialog.UpdateDynamicEntities com os sabores do estoque e os clientes do app
// (os clientes vêm do mais recente para o mais antigo; cabem os primeiros)
function diretivaEntidades(catalogo) {
  if (!catalogo) return null;

  const sabores = (catalogo.sabores || []).map(limparNome).filter(Boolean);
  const vagas = Math.max(0, LIMITE_DYNAMIC_ENTITIES - sabores.length);
  const clientes = (catalogo.clientes || []).map(limparNome).filter(Boolean).slice(0, vagas);

  const tipos = [];
  if (sabores.length) {
    tipos.push({
      name: "TIPO_SALGADO",
      values: sabores.map((nome, i) => ({ id: `SABOR_${i}`, name: { value: nome } })),
    });
  }
  if (clientes.length) {
    tipos.push({
      name: "NOME_CLIENTE",
      values: clientes.map((nome, i) => ({ id: `CLIENTE_${i}`, name: { value: nome } })),
    });
  }
  if (!tipos.length) return null;
  return { type: "Dialog.UpdateDynamicEntities", updateBehavior: "REPLACE", types: tipos };
}

// ---------- skill ----------

/**
 * @param {object} opcoes
 * @param {object} opcoes.servicos  ver o topo do arquivo
 * @param {string} opcoes.skillId   recusa requisições de outra skill
 * @param {boolean} [opcoes.usarDynamicEntities=true]
 */
function criarSkill({ servicos, skillId, usarDynamicEntities = true }) {
  function comEntidades(responseBuilder, catalogo) {
    const diretiva = usarDynamicEntities ? diretivaEntidades(catalogo) : null;
    if (diretiva) responseBuilder.addDirective(diretiva);
    return responseBuilder;
  }

  const LaunchRequestHandler = {
    canHandle(handlerInput) {
      return Alexa.getRequestType(handlerInput.requestEnvelope) === "LaunchRequest";
    },
    async handle(handlerInput) {
      const rb = handlerInput.responseBuilder;
      try {
        comEntidades(rb, await servicos.catalogo());
      } catch (e) {
        console.log("Catálogo indisponível na abertura:", e.message);
      }
      return rb
        .speak(`Simone Salgados. Pode falar o pedido. Por exemplo: ${FALA_EXEMPLO}.`)
        .reprompt(`Pode falar o pedido. Por exemplo: ${FALA_EXEMPLO}.`)
        .getResponse();
    },
  };

  async function gravarPedido(handlerInput, sessao) {
    const rb = handlerInput.responseBuilder;
    if (!sessao.pedido) {
      return rb
        .speak("Perdi o pedido no meio do caminho. Pode falar de novo?")
        .reprompt("Pode falar o pedido de novo.")
        .getResponse();
    }

    const { status, body } = await servicos.gravar(sessao.pedido);
    delete sessao.pedido;
    handlerInput.attributesManager.setSessionAttributes(sessao);

    if (status !== 201) console.error("Pedido recusado:", status, JSON.stringify(body));
    const fala = (body && body.fala) || (status === 201 ? "Anotado!" : FALA_ERRO);
    return rb.speak(fala).withShouldEndSession(true).getResponse();
  }

  const NovoPedidoIntentHandler = {
    canHandle(handlerInput) {
      return Alexa.getRequestType(handlerInput.requestEnvelope) === "IntentRequest"
        && Alexa.getIntentName(handlerInput.requestEnvelope) === "NovoPedidoIntent";
    },
    async handle(handlerInput) {
      const rb = handlerInput.responseBuilder;
      const { intent } = handlerInput.requestEnvelope.request;
      const sessao = handlerInput.attributesManager.getSessionAttributes();

      if (intent.confirmationStatus === "CONFIRMED") {
        return gravarPedido(handlerInput, sessao);
      }

      if (intent.confirmationStatus === "DENIED") {
        delete sessao.pedido;
        handlerInput.attributesManager.setSessionAttributes(sessao);
        return rb
          .speak("Tudo bem, não anotei. Pode falar o pedido de novo. Se o nome estava errado, fale o nome completo.")
          .reprompt("Pode falar o pedido de novo.")
          .getResponse();
      }

      // Falta algum dado: a Alexa pergunta usando os prompts do modelo
      const faltando = SLOTS_OBRIGATORIOS.some((nome) => !(intent.slots && intent.slots[nome] && intent.slots[nome].value));
      if (faltando) {
        return rb.addDelegateDirective(intent).getResponse();
      }

      // Tudo preenchido: o app monta e confere o pedido (não grava nada)
      const previa = await servicos.previa(lerSlots(intent));

      if (previa.ok) {
        sessao.pedido = previa.pedido;
        handlerInput.attributesManager.setSessionAttributes(sessao);
        return rb
          .speak(previa.fala)
          .reprompt("Posso anotar? Responda sim ou não.")
          .addConfirmIntentDirective(intent)
          .getResponse();
      }

      // Algum dado precisa ser corrigido: pergunta só aquele
      comEntidades(rb, previa.catalogo);
      return rb
        .speak(previa.fala)
        .reprompt(previa.fala)
        .addElicitSlotDirective(previa.campo, intentSemSlot(intent, previa.campo))
        .getResponse();
    },
  };

  const HelpIntentHandler = {
    canHandle(handlerInput) {
      return Alexa.getRequestType(handlerInput.requestEnvelope) === "IntentRequest"
        && Alexa.getIntentName(handlerInput.requestEnvelope) === "AMAZON.HelpIntent";
    },
    handle(handlerInput) {
      const fala = `Eu anoto pedidos no app. Diga, por exemplo: ${FALA_EXEMPLO}. `
        + "Ou: cinquenta coxinhas pra Ana amanhã ao meio-dia. Qual é o pedido?";
      return handlerInput.responseBuilder.speak(fala).reprompt("Qual é o pedido?").getResponse();
    },
  };

  const CancelAndStopIntentHandler = {
    canHandle(handlerInput) {
      return Alexa.getRequestType(handlerInput.requestEnvelope) === "IntentRequest"
        && ["AMAZON.CancelIntent", "AMAZON.StopIntent", "AMAZON.NavigateHomeIntent"]
          .includes(Alexa.getIntentName(handlerInput.requestEnvelope));
    },
    handle(handlerInput) {
      return handlerInput.responseBuilder.speak("Tudo bem, até mais.").withShouldEndSession(true).getResponse();
    },
  };

  const FallbackIntentHandler = {
    canHandle(handlerInput) {
      return Alexa.getRequestType(handlerInput.requestEnvelope) === "IntentRequest"
        && Alexa.getIntentName(handlerInput.requestEnvelope) === "AMAZON.FallbackIntent";
    },
    handle(handlerInput) {
      return handlerInput.responseBuilder
        .speak(`Não entendi. Pode falar o pedido assim: ${FALA_EXEMPLO}.`)
        .reprompt("Qual é o pedido?")
        .getResponse();
    },
  };

  const SessionEndedRequestHandler = {
    canHandle(handlerInput) {
      return Alexa.getRequestType(handlerInput.requestEnvelope) === "SessionEndedRequest";
    },
    handle(handlerInput) {
      const { reason, error } = handlerInput.requestEnvelope.request;
      console.log("Sessão encerrada:", reason, error ? JSON.stringify(error) : "");
      return handlerInput.responseBuilder.getResponse();
    },
  };

  const ErrorHandler = {
    canHandle() {
      return true;
    },
    handle(handlerInput, error) {
      console.error("Erro na skill:", error && error.stack ? error.stack : error);
      return handlerInput.responseBuilder.speak(FALA_ERRO).reprompt(FALA_ERRO).getResponse();
    },
  };

  // Log de cada fala (aparece em npm run cf:logs e na aba Observability do painel)
  const LogRequestInterceptor = {
    process(handlerInput) {
      const { request } = handlerInput.requestEnvelope;
      const resumo = { type: request.type };
      if (request.intent) {
        resumo.intent = request.intent.name;
        resumo.dialogState = request.dialogState;
        resumo.confirmationStatus = request.intent.confirmationStatus;
        resumo.slots = lerSlots(request.intent);
      }
      console.log("Pedido da Alexa:", JSON.stringify(resumo));
    },
  };

  return Alexa.SkillBuilders.custom()
    .addRequestHandlers(
      LaunchRequestHandler,
      NovoPedidoIntentHandler,
      HelpIntentHandler,
      CancelAndStopIntentHandler,
      FallbackIntentHandler,
      SessionEndedRequestHandler,
    )
    .addRequestInterceptors(LogRequestInterceptor)
    .addErrorHandlers(ErrorHandler)
    .withSkillId(skillId)
    .withCustomUserAgent("simone-salgados/v2")
    .create();
}

module.exports = { criarSkill, valorSlot, diretivaEntidades };
