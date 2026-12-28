// services/pedidoVoz.js - Regras para montar um pedido a partir do que foi falado na Alexa.
// Funções puras (sem banco), para serem testadas isoladamente.

const FUSO = "America/Sao_Paulo";
const SABORES_POR_SORTIDO = 4; // mesma regra do app (frontend/src/hooks/usePresets.ts)
const LIMIAR_SIMILARIDADE = 0.8;
const FOLGA_MINIMA = 0.1;

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const PALAVRAS_SORTIDOS = new Set([
  "sortido", "sortidos", "sortida", "sortidas",
  "misturado", "misturados", "variado", "variados",
  "de cada sabor", "um de cada", "mix",
]);

const PALAVRAS_MINUSCULAS = new Set(["da", "das", "de", "do", "dos", "e"]);

// minúsculas, sem acento, espaços compactados
function normalizar(texto) {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      atual[j] = Math.min(atual[j - 1] + 1, anterior[j] + 1, anterior[j - 1] + custo);
    }
    anterior = atual;
  }
  return anterior[b.length];
}

// 1 = iguais, 0 = totalmente diferentes
function similaridade(a, b) {
  const maior = Math.max(a.length, b.length);
  if (maior === 0) return 1;
  return 1 - levenshtein(a, b) / maior;
}

function juntarComE(lista) {
  if (lista.length <= 1) return lista.join("");
  return `${lista.slice(0, -1).join(", ")} e ${lista[lista.length - 1]}`;
}

function capitalizarNome(texto) {
  return String(texto)
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .map((palavra, i) => {
      const minuscula = palavra.toLowerCase();
      if (i > 0 && PALAVRAS_MINUSCULAS.has(minuscula)) return minuscula;
      return minuscula.charAt(0).toUpperCase() + minuscula.slice(1);
    })
    .join(" ");
}

// Remove repetidos (ignorando acento e maiúsculas), mantendo a ordem
function deduplicarNomes(nomes) {
  const vistos = new Set();
  const resultado = [];
  for (const nome of nomes) {
    const chave = normalizar(nome);
    if (!chave || vistos.has(chave)) continue;
    vistos.add(chave);
    resultado.push(String(nome).trim());
  }
  return resultado;
}

// ---------- Sabores ----------

function ehSortidos(tipo) {
  return PALAVRAS_SORTIDOS.has(normalizar(tipo));
}

// Chave "fonética" simples: kibe = quibe, risoles = rissole, coxinhas = coxinha
function chaveSabor(texto) {
  return normalizar(texto)
    .replace(/^(bolinhas?|bolinhos?) de /, "")
    .replace(/qu(?=[ei])/g, "k")
    .replace(/ss/g, "s")
    .split(" ")
    .map((p) => p.replace(/eis$/, "el").replace(/oes$/, "ao").replace(/es$/, "e").replace(/s$/, ""))
    .join(" ");
}

const PALAVRAS_LIGACAO = new Set(["de", "do", "da", "e", "com"]);

function palavrasSabor(texto) {
  return chaveSabor(texto)
    .split(" ")
    .filter((p) => p && !PALAVRAS_LIGACAO.has(p));
}

// Itens do estoque cujo nome tem todas as palavras faladas. Com o estoque
// "Presunto e Queijo" e "Rissoles de Queijo": "risoles" acha um, "queijo" acha os dois.
function saboresQueContem(tipo, estoqueItens) {
  const faladas = palavrasSabor(tipo);
  if (faladas.length === 0) return [];
  return estoqueItens.filter((item) => {
    const doItem = new Set(palavrasSabor(item.nome));
    return faladas.every((p) => doItem.has(p));
  });
}

// Acha o item do estoque correspondente ao sabor falado (ou null)
function resolverSabor(tipo, estoqueItens) {
  const alvo = chaveSabor(tipo);
  if (!alvo) return null;

  const exato = estoqueItens.find((item) => chaveSabor(item.nome) === alvo);
  if (exato) return exato;

  // Parte do nome ("risoles" → "Rissoles de Queijo"), só se não houver dúvida
  const contem = saboresQueContem(tipo, estoqueItens);
  if (contem.length === 1) return contem[0];
  if (contem.length > 1) return null;

  const candidatos = estoqueItens
    .map((item) => ({ item, score: similaridade(alvo, chaveSabor(item.nome)) }))
    .filter((c) => c.score >= LIMIAR_SIMILARIDADE)
    .sort((a, b) => b.score - a.score);
  if (candidatos.length === 0) return null;
  if (candidatos.length > 1 && candidatos[0].score - candidatos[1].score < FOLGA_MINIMA) {
    return null;
  }
  return candidatos[0].item;
}

// Divide o total entre os 4 primeiros sabores (na ordem do estoque) que tenham saldo.
// Para 50/100/150/200 dá exatamente o mesmo que os botões do app.
function dividirSortidos(total, estoqueItens) {
  const n = SABORES_POR_SORTIDO;
  if (!Number.isInteger(total) || total < n) {
    return { ok: false, motivo: "total_pequeno", minimo: n };
  }

  const base = Math.floor(total / n);
  const resto = total % n;
  const quantidades = Array.from({ length: n }, (_, i) => base + (i < resto ? 1 : 0));
  const qtdMinima = Math.max(...quantidades);

  const comEstoque = estoqueItens.filter((item) => item.quantidade >= qtdMinima);
  if (comEstoque.length < n) {
    return {
      ok: false,
      motivo: "estoque",
      qtdMinima,
      itensInsuficientes: estoqueItens
        .filter((item) => item.quantidade < qtdMinima)
        .map((item) => ({ nome: item.nome, quantidade: item.quantidade })),
    };
  }

  return {
    ok: true,
    uniforme: quantidades.every((q) => q === quantidades[0]),
    itens: comEstoque.slice(0, n).map((item, i) => ({
      estoque_id: item.id,
      nome: item.nome,
      quantidade: quantidades[i],
    })),
  };
}

// ---------- Cliente ----------

// status: "existente" (achou no app), "ambiguo" (mais de um parecido) ou "novo"
function resolverCliente(falado, conhecidos) {
  const alvo = normalizar(falado);
  if (!alvo) return { status: "vazio" };

  const lista = deduplicarNomes(conhecidos);
  const exato = lista.find((nome) => normalizar(nome) === alvo);
  if (exato) return { status: "existente", nome: exato };

  // Se falou só o primeiro nome, compara também com o primeiro nome dos clientes
  const falouUmaPalavra = !alvo.includes(" ");
  const candidatos = lista
    .map((nome) => {
      const completo = normalizar(nome);
      const primeiro = completo.split(" ")[0];
      const score = Math.max(
        similaridade(alvo, completo),
        falouUmaPalavra ? similaridade(alvo, primeiro) : 0,
      );
      return { nome, score };
    })
    .filter((c) => c.score >= LIMIAR_SIMILARIDADE)
    .sort((a, b) => b.score - a.score);

  if (candidatos.length === 0) {
    return { status: "novo", nome: capitalizarNome(falado) };
  }

  const empatados = candidatos.filter((c) => candidatos[0].score - c.score < FOLGA_MINIMA);
  if (empatados.length > 1) {
    return { status: "ambiguo", sugestoes: empatados.slice(0, 3).map((c) => c.nome) };
  }
  return { status: "existente", nome: candidatos[0].nome };
}

// ---------- Data e horário ----------

function hojeBRT(agora = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

function somarDias(dataISO, dias) {
  const d = new Date(`${dataISO}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// AMAZON.DATE: aceita só dia exato (YYYY-MM-DD). Vazio = hoje.
function normalizarData(valor, hoje) {
  if (valor === undefined || valor === null || String(valor).trim() === "") return hoje;
  const texto = String(valor).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const d = new Date(`${texto}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== texto) return null;
  return texto;
}

// AMAZON.TIME: "16:00". Rejeita "MO", "AF", "EV", "NI" (manhã/tarde/noite sem hora).
// "às 4" sem dizer "da tarde" vira 16h: não existe entrega de madrugada.
function normalizarHorario(valor) {
  const match = String(valor ?? "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  let hora = parseInt(match[1], 10);
  const minuto = parseInt(match[2], 10);
  if (hora > 23 || minuto > 59) return null;
  if (hora >= 1 && hora <= 7) hora += 12;
  return `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}

// A entrega precisa estar pelo menos 5 min no futuro (mesma regra do POST /api/entregas)
function horarioNoFuturo(data, horario, agora = new Date()) {
  const quando = new Date(`${data}T${horario}:00-03:00`);
  return quando.getTime() > agora.getTime() + 5 * 60 * 1000;
}

function descreverDia(data, hoje) {
  if (data === hoje) return "hoje";
  if (data === somarDias(hoje, 1)) return "amanhã";
  const [, mes, dia] = data.split("-").map(Number);
  return `dia ${dia} de ${MESES[mes - 1]}`;
}

function descreverHorario(horario) {
  const [hora, minuto] = horario.split(":").map(Number);
  if (hora === 12 && minuto === 0) return "ao meio-dia";
  if (hora === 0 && minuto === 0) return "à meia-noite";
  const prefixo = hora === 1 ? "à" : "às";
  const unidade = hora === 1 ? "hora" : "horas";
  return minuto === 0 ? `${prefixo} ${hora} ${unidade}` : `${prefixo} ${hora} e ${minuto}`;
}

function descreverQuando(data, horario, hoje) {
  return `${descreverDia(data, hoje)} ${descreverHorario(horario)}`;
}

// ---------- Texto do pedido ----------

// Mesmo formato do app (frontend/src/utils/order.ts → buildDescricao)
function montarDescricao(itens, cliente) {
  if (itens.length === 0) return cliente;
  const itensTexto = itens.map((i) => `${i.quantidade}x ${i.nome}`).join(", ");
  return `${itensTexto} - ${cliente}`;
}

// "100 sortidos, 25 de cada: coxinha, kibe, presunto e queijo e rissoles de queijo, pra Simone, hoje às 16 horas"
function falaResumo({ total, sortidos, uniforme, itens, cliente, clienteNovo, data, horario, hoje }) {
  const nomes = (lista) => lista.map((i) => i.nome.toLowerCase());
  let oQue;
  if (sortidos && uniforme) {
    oQue = `${total} sortidos, ${itens[0].quantidade} de cada: ${juntarComE(nomes(itens))}`;
  } else if (sortidos) {
    oQue = `${total} sortidos: ${juntarComE(itens.map((i) => `${i.quantidade} de ${i.nome.toLowerCase()}`))}`;
  } else {
    oQue = `${total} de ${itens[0].nome.toLowerCase()}`;
  }
  const paraQuem = clienteNovo
    ? `pra ${cliente}, primeiro pedido com esse nome`
    : `pra ${cliente}`;
  return `${oQue}, ${paraQuem}, ${descreverQuando(data, horario, hoje)}`;
}

module.exports = {
  normalizar,
  similaridade,
  juntarComE,
  capitalizarNome,
  deduplicarNomes,
  ehSortidos,
  resolverSabor,
  saboresQueContem,
  dividirSortidos,
  resolverCliente,
  hojeBRT,
  somarDias,
  normalizarData,
  normalizarHorario,
  horarioNoFuturo,
  descreverHorario,
  descreverQuando,
  montarDescricao,
  falaResumo,
};
