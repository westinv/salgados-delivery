// Skill "Simone Salgados": anota pedidos de salgados por voz no app.
// Fluxo: Alexa entende os slots → /api/alexa/previa monta e valida o pedido →
// a Alexa lê o resumo e pede confirmação → /api/alexa/pedidos grava.
const Alexa = require('ask-sdk-core');
const { criarApi } = require('./api');

let config = null;
try {
  config = require('./config');
} catch (e) {
  console.error('config.js não encontrado: copie config.example.js para config.js e preencha.');
}
const api = config ? criarApi(config) : null;

const SLOTS_OBRIGATORIOS = ['quantidade', 'tipo', 'cliente', 'horario'];
const LIMITE_DYNAMIC_ENTITIES = 100; // limite da Alexa, contando sinônimos

const FALA_EXEMPLO = 'cem sortidos pra Ana hoje às quatro da tarde';
const FALA_SEM_CONFIG = 'A skill ainda não foi configurada. Falta o arquivo config.js com o endereço e o token do app.';
const FALA_TOKEN = 'O app recusou o acesso. O token da skill está diferente do token cadastrado no app.';
const FALA_DESLIGADO = 'A integração com a Alexa está desligada no app. Falta cadastrar o token no servidor.';
const FALA_ACORDANDO = 'O app está acordando e demorou pra responder. Tenta de novo daqui a um minuto.';
const FALA_SEM_RESPOSTA_AO_GRAVAR = 'Não tive resposta do app. Confira no app se o pedido entrou antes de pedir de novo.';
const FALA_ERRO = 'Desculpe, deu um problema. Pode tentar de novo?';

// ---------- utilitários ----------

// Valor do slot, preferindo o nome canônico da entity resolution
// (primeiro a lista dinâmica com os nomes do app, depois a lista fixa do modelo)
function valorSlot(slot) {
  if (!slot || !slot.value) return undefined;
  const autoridades = (slot.resolutions && slot.resolutions.resolutionsPerAuthority) || [];
  const ordenadas = autoridades
    .slice()
    .sort((a, b) => Number(b.authority.includes('.dynamic.')) - Number(a.authority.includes('.dynamic.')));
  for (const autoridade of ordenadas) {
    if (autoridade.status && autoridade.status.code === 'ER_SUCCESS_MATCH' && autoridade.values && autoridade.values.length) {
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
  return String(nome).replace(/[^\p{L}\p{N}' -]/gu, ' ').replace(/\s+/g, ' ').trim();
}

// Dialog.UpdateDynamicEntities com os sabores do estoque e os clientes do app
function diretivaEntidades(catalogo) {
  if (!config.USAR_DYNAMIC_ENTITIES || !catalogo) return null;

  const sabores = (catalogo.sabores || []).map(limparNome).filter(Boolean);
  const vagas = Math.max(0, LIMITE_DYNAMIC_ENTITIES - sabores.length);
  const clientes = (catalogo.clientes || []).map(limparNome).filter(Boolean).slice(0, vagas);

  const tipos = [];
  if (sabores.length) {
    tipos.push({
      name: 'TIPO_SALGADO',
      values: sabores.map((nome, i) => ({ id: `SABOR_${i}`, name: { value: nome } })),
    });
  }
  if (clientes.length) {
    tipos.push({
      name: 'NOME_CLIENTE',
      values: clientes.map((nome, i) => ({ id: `CLIENTE_${i}`, name: { value: nome } })),
    });
  }
  if (!tipos.length) return null;
  return { type: 'Dialog.UpdateDynamicEntities', updateBehavior: 'REPLACE', types: tipos };
}

function comEntidades(responseBuilder, catalogo) {
  const diretiva = diretivaEntidades(catalogo);
  if (diretiva) responseBuilder.addDirective(diretiva);
  return responseBuilder;
}

// Fala para respostas de erro do app (401, 503, 5xx...)
function falaDeStatus(status, body) {
  if (status === 401) return FALA_TOKEN;
  if (status === 503) return FALA_DESLIGADO;
  if (body && body.fala) return body.fala;
  return FALA_ERRO;
}

// ---------- handlers ----------

const LaunchRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'LaunchRequest';
  },
  async handle(handlerInput) {
    const rb = handlerInput.responseBuilder;
    if (!api) return rb.speak(FALA_SEM_CONFIG).withShouldEndSession(true).getResponse();

    // Também serve para acordar o servidor enquanto a pessoa fala o pedido
    try {
      const { status, body } = await api.catalogo(3000);
      if (status === 200) comEntidades(rb, body);
    } catch (e) {
      console.log('Catálogo indisponível na abertura:', e.message);
    }

    return rb
      .speak(`Simone Salgados. Pode falar o pedido. Por exemplo: ${FALA_EXEMPLO}.`)
      .reprompt(`Pode falar o pedido. Por exemplo: ${FALA_EXEMPLO}.`)
      .getResponse();
  },
};

const NovoPedidoIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'NovoPedidoIntent';
  },
  async handle(handlerInput) {
    const rb = handlerInput.responseBuilder;
    if (!api) return rb.speak(FALA_SEM_CONFIG).withShouldEndSession(true).getResponse();

    const { intent } = handlerInput.requestEnvelope.request;
    const sessao = handlerInput.attributesManager.getSessionAttributes();

    if (intent.confirmationStatus === 'CONFIRMED') {
      return gravarPedido(handlerInput, sessao);
    }

    if (intent.confirmationStatus === 'DENIED') {
      delete sessao.pedido;
      handlerInput.attributesManager.setSessionAttributes(sessao);
      return rb
        .speak('Tudo bem, não anotei. Pode falar o pedido de novo. Se o nome estava errado, fale o nome completo.')
        .reprompt('Pode falar o pedido de novo.')
        .getResponse();
    }

    // Falta algum dado: a Alexa pergunta usando os prompts do modelo
    const faltando = SLOTS_OBRIGATORIOS.some((nome) => !(intent.slots && intent.slots[nome] && intent.slots[nome].value));
    if (faltando) {
      return rb.addDelegateDirective(intent).getResponse();
    }

    // Tudo preenchido: o app monta e confere o pedido
    let resposta;
    try {
      resposta = await api.previa(lerSlots(intent));
    } catch (e) {
      console.error('Erro na prévia:', e.code || '', e.message);
      return rb.speak(FALA_ACORDANDO).withShouldEndSession(true).getResponse();
    }

    const { status, body } = resposta;

    if (status === 200 && body && body.ok) {
      sessao.pedido = body.pedido;
      handlerInput.attributesManager.setSessionAttributes(sessao);
      return rb
        .speak(body.fala)
        .reprompt('Posso anotar? Responda sim ou não.')
        .addConfirmIntentDirective(intent)
        .getResponse();
    }

    // Algum dado precisa ser corrigido: pergunta só aquele
    if (status === 422 && body && body.campo) {
      comEntidades(rb, body.catalogo);
      return rb
        .speak(body.fala)
        .reprompt(body.fala)
        .addElicitSlotDirective(body.campo, intentSemSlot(intent, body.campo))
        .getResponse();
    }

    console.error('Prévia recusada:', status, JSON.stringify(body));
    return rb.speak(falaDeStatus(status, body)).withShouldEndSession(true).getResponse();
  },
};

async function gravarPedido(handlerInput, sessao) {
  const rb = handlerInput.responseBuilder;
  if (!sessao.pedido) {
    return rb
      .speak('Perdi o pedido no meio do caminho. Pode falar de novo?')
      .reprompt('Pode falar o pedido de novo.')
      .getResponse();
  }

  let resposta;
  try {
    resposta = await api.criarPedido(sessao.pedido);
  } catch (e) {
    console.error('Erro ao gravar pedido:', e.code || '', e.message);
    return rb.speak(FALA_SEM_RESPOSTA_AO_GRAVAR).withShouldEndSession(true).getResponse();
  }

  delete sessao.pedido;
  handlerInput.attributesManager.setSessionAttributes(sessao);

  const { status, body } = resposta;
  if (status === 201) {
    return rb.speak((body && body.fala) || 'Anotado!').withShouldEndSession(true).getResponse();
  }

  console.error('Pedido recusado:', status, JSON.stringify(body));
  return rb.speak(falaDeStatus(status, body)).withShouldEndSession(true).getResponse();
}

const HelpIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.HelpIntent';
  },
  handle(handlerInput) {
    const fala = `Eu anoto pedidos no app. Diga, por exemplo: ${FALA_EXEMPLO}. `
      + 'Ou: cinquenta coxinhas pra Ana amanhã ao meio-dia. Qual é o pedido?';
    return handlerInput.responseBuilder.speak(fala).reprompt('Qual é o pedido?').getResponse();
  },
};

const CancelAndStopIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && ['AMAZON.CancelIntent', 'AMAZON.StopIntent', 'AMAZON.NavigateHomeIntent']
        .includes(Alexa.getIntentName(handlerInput.requestEnvelope));
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder.speak('Tudo bem, até mais.').withShouldEndSession(true).getResponse();
  },
};

const FallbackIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.FallbackIntent';
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder
      .speak(`Não entendi. Pode falar o pedido assim: ${FALA_EXEMPLO}.`)
      .reprompt('Qual é o pedido?')
      .getResponse();
  },
};

const SessionEndedRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'SessionEndedRequest';
  },
  handle(handlerInput) {
    const { reason, error } = handlerInput.requestEnvelope.request;
    console.log('Sessão encerrada:', reason, error ? JSON.stringify(error) : '');
    return handlerInput.responseBuilder.getResponse();
  },
};

const ErrorHandler = {
  canHandle() {
    return true;
  },
  handle(handlerInput, error) {
    console.error('Erro na skill:', error && error.stack ? error.stack : error);
    return handlerInput.responseBuilder.speak(FALA_ERRO).reprompt(FALA_ERRO).getResponse();
  },
};

// Log de cada pedido da Alexa (aparece nos logs do CloudWatch, aba Code → CloudWatch Logs)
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
    console.log('Pedido da Alexa:', JSON.stringify(resumo));
  },
};

exports.handler = Alexa.SkillBuilders.custom()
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
  .withCustomUserAgent('simone-salgados/v1')
  .lambda();
