// services/lembretes-mensais.js - Geração dos lembretes avulsos a partir dos mensais
//
// Mesma lógica de routes/lembretes-mensais.js (Express), sem os setInterval:
// aqui a sincronização é chamada pelo cron de hora em hora.
const { lembretesMensais, lembretes } = require("../../database");
const { executarEmLote, stmtDefinirNotificado } = require("../consultas");
const { FUSO_NEGOCIO, dataHoraBrasilia, momentoDoAviso } = require("../utils/data");

function agoraNoFuso() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: FUSO_NEGOCIO }));
}

function formatarData(ano, mes, diaDoMes) {
  // Ajusta para o último dia do mês se o dia não existe
  const ultimoDiaMes = new Date(ano, mes + 1, 0).getDate();
  const diaFinal = Math.min(diaDoMes, ultimoDiaMes);
  return `${ano}-${String(mes + 1).padStart(2, "0")}-${String(diaFinal).padStart(2, "0")}`;
}

// Calcula a data da próxima ocorrência do lembrete mensal
function calcularProximaData(diaDoMes) {
  const agoraBR = agoraNoFuso();
  let ano = agoraBR.getFullYear();
  let mes = agoraBR.getMonth(); // 0-indexed

  // Se o dia já passou neste mês, usa o próximo mês
  if (agoraBR.getDate() > diaDoMes) {
    mes++;
    if (mes > 11) {
      mes = 0;
      ano++;
    }
  }

  return formatarData(ano, mes, diaDoMes);
}

// Calcula a data para o mês atual (independente se já passou)
function calcularDataMesAtual(diaDoMes) {
  const agoraBR = agoraNoFuso();
  return formatarData(agoraBR.getFullYear(), agoraBR.getMonth(), diaDoMes);
}

// Gera o lembrete avulso para um lembrete mensal (se ainda não existe)
async function gerarLembreteAvulso(lembreteMensal) {
  const pendentes = await lembretes.buscarPendentesPorMensalId(lembreteMensal.id);
  if (pendentes.length > 0) return null;

  const agora = Date.now();
  const duasHoras = 2 * 60 * 60 * 1000;

  // Mês atual se ainda não passou (+2h), senão o próximo mês
  const dataMesAtual = calcularDataMesAtual(lembreteMensal.dia_do_mes);
  const dataFinal =
    agora > dataHoraBrasilia(dataMesAtual, lembreteMensal.horario).getTime() + duasHoras
      ? calcularProximaData(lembreteMensal.dia_do_mes)
      : dataMesAtual;

  // Não cria se a data final já passou há mais de 2h
  if (agora > dataHoraBrasilia(dataFinal, lembreteMensal.horario).getTime() + duasHoras) {
    return null;
  }

  const novoLembrete = await lembretes.criar({
    data: dataFinal,
    horario: lembreteMensal.horario,
    descricao: `📅 ${lembreteMensal.descricao}`,
    antecedencia_minutos: lembreteMensal.antecedencia_minutos,
    lembrete_mensal_id: lembreteMensal.id,
  });

  // Se o momento do aviso já passou, não avisa atrasado (igual ao Express)
  if (momentoDoAviso(novoLembrete) <= new Date()) {
    await executarEmLote([stmtDefinirNotificado("lembretes", novoLembrete.id, true)]);
  }

  console.log(
    `Lembrete avulso ${novoLembrete.id} criado para mensal ${lembreteMensal.id} (${lembreteMensal.descricao}) em ${dataFinal}`,
  );

  return novoLembrete;
}

// Verifica e gera lembretes avulsos para todos os mensais ativos
async function sincronizarLembretesMensais() {
  try {
    const mensaisAtivos = await lembretesMensais.listarAtivos();

    for (const mensal of mensaisAtivos) {
      await gerarLembreteAvulso(mensal);
    }

    console.log(`Sincronização de ${mensaisAtivos.length} lembretes mensais concluída`);
  } catch (error) {
    console.error("Erro ao sincronizar lembretes mensais:", error.message);
  }
}

module.exports = { gerarLembreteAvulso, sincronizarLembretesMensais };
