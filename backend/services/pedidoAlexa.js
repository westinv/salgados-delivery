// services/pedidoAlexa.js - Pedidos por voz da skill "Simone Salgados" (Alexa → app)
//
// Compartilhado pelo Express (routes/alexa.js) e pelo Worker (src/routes/alexa.js):
// as rotas só traduzem HTTP. Para gravar, cada versão passa o seu criarEntrega.
const { entregas, estoque } = require("../database");
const voz = require("./pedidoVoz");

const QUANTIDADE_MAXIMA = 1000;

const FALA_ERRO_PREVIA = "Deu um erro no app ao montar o pedido.";
const FALA_ERRO_PEDIDO = "Deu um erro no app e o pedido não foi anotado.";

function antecedenciaPadrao() {
  return parseInt(process.env.ALEXA_ANTECEDENCIA_MINUTOS, 10) || 30;
}

async function carregarCatalogo() {
  const [estoqueItens, clientes] = await Promise.all([
    estoque.listar(),
    entregas.listarClientes(),
  ]);
  return {
    estoqueItens,
    catalogo: {
      sabores: estoqueItens.map((i) => i.nome),
      clientes: voz.deduplicarNomes(clientes),
    },
  };
}

function erro(campo, fala, extra = {}) {
  return { ok: false, campo, fala, ...extra };
}

// Monta o pedido no formato do app a partir dos slots da Alexa, sem gravar nada.
async function montarPrevia(corpo, agora = new Date()) {
  const { estoqueItens, catalogo } = await carregarCatalogo();
  const comCatalogo = (resultado) => ({ ...resultado, catalogo });
  const hoje = voz.hojeBRT(agora);

  // Quantidade
  const total = Number(corpo.quantidade);
  if (!Number.isInteger(total) || total < 1 || total > QUANTIDADE_MAXIMA) {
    return comCatalogo(erro("quantidade", "Não entendi a quantidade. Quantos salgados?"));
  }

  // Tipo: sortidos ou um sabor
  const tipo = String(corpo.tipo ?? "").trim();
  if (!tipo) {
    return comCatalogo(erro("tipo", "Quais salgados? Pode dizer sortidos, ou um sabor."));
  }

  const sortidos = voz.ehSortidos(tipo);
  let itens;
  let uniforme = true;
  if (sortidos) {
    const divisao = voz.dividirSortidos(total, estoqueItens);
    if (!divisao.ok && divisao.motivo === "total_pequeno") {
      return comCatalogo(erro("quantidade",
        `Sortidos precisam de pelo menos ${divisao.minimo} salgados. Quantos vão ser?`));
    }
    if (!divisao.ok) {
      const faltando = voz.juntarComE(
        divisao.itensInsuficientes.map((i) => `${i.quantidade} de ${i.nome.toLowerCase()}`),
      );
      return comCatalogo(erro("quantidade",
        `Não tem estoque pra ${total} sortidos. Precisa de ${divisao.qtdMinima} de cada sabor` +
        `${faltando ? `, e só tem ${faltando}` : ""}. Quer mudar a quantidade?`));
    }
    itens = divisao.itens;
    uniforme = divisao.uniforme;
  } else {
    const sabor = voz.resolverSabor(tipo, estoqueItens);
    const parecidos = sabor ? [] : voz.saboresQueContem(tipo, estoqueItens);
    if (parecidos.length > 1) {
      const nomes = parecidos.map((i) => i.nome.toLowerCase());
      const lista = `${nomes.slice(0, -1).join(", ")}, ou ${nomes[nomes.length - 1]}`;
      return comCatalogo(erro("tipo",
        `Qual ${nomes.length === 2 ? "dos dois" : "deles"}: ${lista}?`,
        { sugestoes: parecidos.map((i) => i.nome) }));
    }
    if (!sabor) {
      const opcoes = voz.juntarComE(estoqueItens.map((i) => i.nome.toLowerCase()));
      return comCatalogo(erro("tipo",
        `Não achei ${tipo} no estoque.${opcoes ? ` Os sabores são ${opcoes}, ou sortidos.` : ""} Qual vai ser?`));
    }
    if (sabor.quantidade < total) {
      return comCatalogo(erro("quantidade",
        `Só tem ${sabor.quantidade} de ${sabor.nome.toLowerCase()} no estoque. Quer mudar a quantidade?`));
    }
    itens = [{ estoque_id: sabor.id, nome: sabor.nome, quantidade: total }];
  }

  // Cliente
  const cliente = voz.resolverCliente(corpo.cliente, catalogo.clientes);
  if (cliente.status === "vazio") {
    return comCatalogo(erro("cliente", "Pra quem é o pedido?"));
  }
  if (cliente.status === "ambiguo") {
    const opcoes = cliente.sugestoes.join(" ou ");
    return comCatalogo(erro("cliente",
      `Você quis dizer ${opcoes}? Se for outra pessoa, fale o nome completo.`,
      { sugestoes: cliente.sugestoes }));
  }

  // Data e horário
  const data = voz.normalizarData(corpo.data, hoje);
  if (!data) {
    return comCatalogo(erro("data", "Pra que dia é a entrega? Pode dizer hoje, amanhã ou o dia do mês."));
  }
  const horario = voz.normalizarHorario(corpo.horario);
  if (!horario) {
    return comCatalogo(erro("horario", "Que horas exatamente? Por exemplo, quatro da tarde."));
  }
  if (data < hoje) {
    return comCatalogo(erro("data", "Essa data já passou. Pra que dia é a entrega?"));
  }
  if (!voz.horarioNoFuturo(data, horario, agora)) {
    // Sem data falada a skill assume hoje: se a hora de hoje já passou, o que falta é o dia
    // (ex.: "amanhã" que a Alexa não pegou), e perguntar a hora deixaria o pedido preso em hoje.
    const dataFalada = String(corpo.data ?? "").trim() !== "";
    if (!dataFalada) {
      return comCatalogo(erro("data",
        `Hoje ${voz.descreverHorario(horario)} já passou. Pra que dia é a entrega?`));
    }
    return comCatalogo(erro("horario",
      "Esse horário já passou ou está muito em cima. Pra que horas é a entrega?"));
  }

  const resumo = voz.falaResumo({
    total,
    sortidos,
    uniforme,
    itens,
    cliente: cliente.nome,
    clienteNovo: cliente.status === "novo",
    data,
    horario,
    hoje,
  });

  return comCatalogo({
    ok: true,
    pedido: {
      data,
      horario,
      descricao: voz.montarDescricao(itens, cliente.nome),
      cliente: cliente.nome,
      embalagem: "",
      antecedencia_minutos: antecedenciaPadrao(),
      itens: itens.map((i) => ({ estoque_id: i.estoque_id, quantidade: i.quantidade })),
    },
    cliente: { status: cliente.status, nome: cliente.nome },
    resumo,
    fala: `Confirmando: ${resumo}. Posso anotar?`,
  });
}

// Grava o pedido montado pela prévia (corpo = { pedido } ou o próprio pedido).
// criarEntrega é o da versão que chamou e revalida tudo (estoque, horário).
// Retorna { status, body }, com a frase da Alexa em body.fala.
async function gravarPedido(corpo, criarEntrega) {
  const pedido = corpo?.pedido || corpo || {};
  const payload = {
    ...pedido,
    embalagem: pedido.embalagem || "",
    antecedencia_minutos: pedido.antecedencia_minutos || antecedenciaPadrao(),
  };
  const { status, body } = await criarEntrega(payload);

  if (status === 201) {
    const total = (payload.itens || []).reduce((soma, i) => soma + (Number(i.quantidade) || 0), 0);
    const quando = voz.descreverQuando(payload.data, payload.horario, voz.hojeBRT());
    body.fala = `Anotado! ${total} salgados pra ${payload.cliente}, ${quando}.`;
  } else {
    body.fala = `Não consegui anotar. ${body.error || ""}`.trim();
  }
  return { status, body };
}

module.exports = {
  QUANTIDADE_MAXIMA,
  FALA_ERRO_PREVIA,
  FALA_ERRO_PEDIDO,
  carregarCatalogo,
  montarPrevia,
  gravarPedido,
};
