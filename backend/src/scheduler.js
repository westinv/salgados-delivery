// scheduler.js - Tarefas agendadas do Worker (Cron Triggers)
//
// Substitui os setTimeout/setInterval da versão Express. Em vez de guardar um
// timer em memória para cada aviso, o cron roda a cada minuto e pergunta ao
// banco o que está vencido. O estado fica todo no banco (status + notificado),
// então um deploy ou restart nunca perde aviso.
const { tokens } = require("../database");
const { enviarAnuncio } = require("./services/alexa");
const { sincronizarLembretesMensais } = require("./services/lembretes-mensais");
const {
  listarAgendados,
  reivindicarAviso,
  executarEmLote,
  stmtDefinirNotificado,
  stmtMudarStatus,
} = require("./consultas");
const { dataHoraBrasilia, momentoDoAviso } = require("./utils/data");

// Crons declarados no wrangler.toml
const CRON_A_CADA_MINUTO = "* * * * *";
const CRON_DE_HORA_EM_HORA = "0 * * * *";

// Espera entre um anúncio e outro, para não sobrepor falas na Alexa
const INTERVALO_ENTRE_ANUNCIOS_MS = 15000;

// Se o cron atrasar mais que isso, o texto usa os minutos que realmente faltam
const TOLERANCIA_ATRASO_MS = 2 * 60 * 1000;

const DUAS_HORAS_MS = 2 * 60 * 60 * 1000;

const TIPOS = {
  entregas: {
    statusAposPrazo: "atencao", // entrega que passou 2h vira "atenção"
    texto: (registro, minutos) =>
      `Atenção! Em ${minutos} minutos você tem uma entrega: ${registro.descricao}`,
  },
  lembretes: {
    statusAposPrazo: "concluido", // lembrete que passou 2h é concluído
    texto: (registro, minutos) =>
      `Lembrete! Em ${minutos} minutos: ${registro.descricao}`,
  },
};

function minutosNoTexto(registro, agora) {
  const atraso = agora - momentoDoAviso(registro).getTime();
  if (atraso <= TOLERANCIA_ATRASO_MS) return registro.antecedencia_minutos || 30;

  const faltam = dataHoraBrasilia(registro.data, registro.horario).getTime() - agora;
  return Math.max(1, Math.ceil(faltam / 60000));
}

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Separa os registros agendados de uma tabela em:
 * - avisar: o momento do aviso chegou e o evento ainda não aconteceu
 * - descartar: o evento já passou sem aviso (só marca como notificado)
 * - expirados: passaram 2h do horário (auto-conclusão)
 */
function classificar(registros, agora) {
  const avisar = [];
  const descartar = [];
  const expirados = [];

  for (const registro of registros) {
    const horario = dataHoraBrasilia(registro.data, registro.horario).getTime();

    if (agora >= horario + DUAS_HORAS_MS) {
      expirados.push(registro);
    }

    if (registro.notificado) continue;
    if (horario <= agora) {
      descartar.push(registro);
    } else if (momentoDoAviso(registro).getTime() <= agora) {
      avisar.push(registro);
    }
  }

  return { avisar, descartar, expirados };
}

async function processarAvisos({ intervaloEntreAnunciosMs = INTERVALO_ENTRE_ANUNCIOS_MS, agora = Date.now() } = {}) {
  const pendentes = [];
  const manutencao = [];

  for (const tabela of Object.keys(TIPOS)) {
    let registros;
    try {
      registros = await listarAgendados(tabela);
    } catch (error) {
      console.error(`Erro ao buscar ${tabela} agendados (banco indisponível):`, error.message);
      continue;
    }

    const { avisar, descartar, expirados } = classificar(registros, agora);

    for (const registro of descartar) {
      console.log(`${tabela} ${registro.id}: horário já passou, aviso descartado`);
      manutencao.push(stmtDefinirNotificado(tabela, registro.id, true));
    }
    for (const registro of expirados) {
      console.log(`${tabela} ${registro.id}: passou 2h, status -> ${TIPOS[tabela].statusAposPrazo}`);
      manutencao.push(stmtMudarStatus(tabela, registro.id, TIPOS[tabela].statusAposPrazo));
    }
    for (const registro of avisar) {
      pendentes.push({ tabela, registro });
    }
  }

  if (manutencao.length > 0) {
    await executarEmLote(manutencao);
  }

  if (pendentes.length === 0) return { enviados: 0 };

  // Sem Voice Monkey configurado, deixa pendente: o aviso sai quando configurar
  const tokenData = await tokens.obter();
  if (!tokenData?.access_token) {
    console.warn(`${pendentes.length} aviso(s) pendente(s), mas o Voice Monkey não está configurado`);
    return { enviados: 0 };
  }

  let enviados = 0;
  for (const { tabela, registro } of pendentes) {
    // Marca antes de enviar: se outra execução já pegou, pula
    if (!(await reivindicarAviso(tabela, registro.id))) continue;

    if (enviados > 0 && intervaloEntreAnunciosMs > 0) {
      await esperar(intervaloEntreAnunciosMs);
    }

    const texto = TIPOS[tabela].texto(registro, minutosNoTexto(registro, Date.now()));
    const resultado = await enviarAnuncio(texto);
    if (resultado.sent) {
      enviados++;
    } else {
      console.error(`Falha no aviso de ${tabela} ${registro.id}:`, resultado.error);
    }
  }

  return { enviados };
}

// Chamado pelo handler scheduled() do Worker
async function executarCron(cron, opcoes) {
  if (cron === CRON_DE_HORA_EM_HORA) {
    await sincronizarLembretesMensais();
    return;
  }
  await processarAvisos(opcoes);
}

module.exports = {
  CRON_A_CADA_MINUTO,
  CRON_DE_HORA_EM_HORA,
  classificar,
  processarAvisos,
  executarCron,
};
