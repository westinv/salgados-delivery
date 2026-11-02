// consultas.js - Queries usadas só pela versão Cloudflare Workers
//
// No plano free do Workers cada query no Turso conta como um subrequest (limite
// de ~50 por execução). Por isso aqui ficam as versões sem N+1: buscas em lote
// com IN/JOIN e escritas agrupadas em db.batch (um subrequest e transacional).
// Ficam separadas do database.js para não mexer no servidor Express enquanto os
// dois convivem.
const { db } = require("../database");

function nowIso() {
  return new Date().toISOString();
}

// Busca vários itens de estoque de uma vez. Retorna um Map id -> item.
async function estoquePorIds(ids) {
  const unicos = [...new Set(ids.map(Number))];
  if (unicos.length === 0) return new Map();

  const result = await db.execute({
    sql: `SELECT * FROM estoque WHERE id IN (${unicos.map(() => "?").join(",")})`,
    args: unicos,
  });
  return new Map(result.rows.map((row) => [Number(row.id), row]));
}

// Entregas de uma data com os itens já agrupados (antes: 1 query por entrega).
async function entregasComItensPorData(data) {
  const [entregasResult, itensResult] = await db.batch(
    [
      {
        sql: "SELECT * FROM entregas WHERE data = ? ORDER BY horario ASC",
        args: [data],
      },
      {
        sql: `SELECT ip.*, e.nome, e.preco_unitario
              FROM itens_pedido ip
              JOIN estoque e ON ip.estoque_id = e.id
              JOIN entregas en ON ip.entrega_id = en.id
              WHERE en.data = ?`,
        args: [data],
      },
    ],
    "read",
  );

  const itensPorEntrega = new Map();
  for (const item of itensResult.rows) {
    const lista = itensPorEntrega.get(item.entrega_id) || [];
    lista.push(item);
    itensPorEntrega.set(item.entrega_id, lista);
  }

  return entregasResult.rows.map((entrega) => ({
    ...entrega,
    itens: itensPorEntrega.get(entrega.id) || [],
  }));
}

// Entregas concluídas no período com seus itens, em uma linha por item.
// Entregas sem itens aparecem uma vez com nome = null.
async function itensDeEntregasConcluidas(dataInicio, dataFim) {
  const result = await db.execute({
    sql: `SELECT en.id AS entrega_id, en.data, ip.quantidade, es.nome, es.preco_unitario
          FROM entregas en
          LEFT JOIN itens_pedido ip ON ip.entrega_id = en.id
          LEFT JOIN estoque es ON es.id = ip.estoque_id
          WHERE en.status = 'concluida' AND en.data BETWEEN ? AND ?`,
    args: [dataInicio, dataFim],
  });
  return result.rows;
}

// --- Escritas de itens do pedido + estoque (sempre em um único batch) ---

function stmtAdicionarItem(entregaId, estoqueId, quantidade) {
  return {
    sql: "INSERT INTO itens_pedido (entrega_id, estoque_id, quantidade) VALUES (?, ?, ?)",
    args: [entregaId, estoqueId, quantidade],
  };
}

function stmtDebitarEstoque(estoqueId, quantidade) {
  return {
    sql: `UPDATE estoque SET quantidade = quantidade - ?,
          updated_at = ? WHERE id = ? AND quantidade >= ?`,
    args: [quantidade, nowIso(), estoqueId, quantidade],
  };
}

function stmtCreditarEstoque(estoqueId, quantidade) {
  return {
    sql: `UPDATE estoque SET quantidade = quantidade + ?,
          updated_at = ? WHERE id = ?`,
    args: [quantidade, nowIso(), estoqueId],
  };
}

async function executarEmLote(statements) {
  if (statements.length === 0) return [];
  return db.batch(statements, "write");
}

// --- Avisos da Alexa (scheduler) ---

// Tabelas com aviso: os nomes de status diferem entre entregas e lembretes.
const TABELAS_AVISO = {
  entregas: { status: "agendada" },
  lembretes: { status: "agendado" },
};

// Registros ainda agendados (para avisos e auto-conclusão).
async function listarAgendados(tabela) {
  const { status } = TABELAS_AVISO[tabela];
  const result = await db.execute({
    sql: `SELECT * FROM ${tabela} WHERE status = ?`,
    args: [status],
  });
  return result.rows;
}

// Marca o aviso como enviado só se ninguém marcou antes. Retorna true se esta
// execução "ganhou" o aviso: assim duas execuções do cron nunca falam o mesmo.
async function reivindicarAviso(tabela, id) {
  if (!TABELAS_AVISO[tabela]) throw new Error(`Tabela inválida: ${tabela}`);
  const result = await db.execute({
    sql: `UPDATE ${tabela} SET notificado = 1 WHERE id = ? AND notificado = 0`,
    args: [id],
  });
  return result.rowsAffected === 1;
}

function stmtDefinirNotificado(tabela, id, notificado) {
  if (!TABELAS_AVISO[tabela]) throw new Error(`Tabela inválida: ${tabela}`);
  return {
    sql: `UPDATE ${tabela} SET notificado = ? WHERE id = ?`,
    args: [notificado ? 1 : 0, id],
  };
}

function stmtMudarStatus(tabela, id, status) {
  if (!TABELAS_AVISO[tabela]) throw new Error(`Tabela inválida: ${tabela}`);
  return {
    sql: `UPDATE ${tabela} SET status = ? WHERE id = ?`,
    args: [status, id],
  };
}

module.exports = {
  estoquePorIds,
  entregasComItensPorData,
  itensDeEntregasConcluidas,
  stmtAdicionarItem,
  stmtDebitarEstoque,
  stmtCreditarEstoque,
  executarEmLote,
  listarAgendados,
  reivindicarAviso,
  stmtDefinirNotificado,
  stmtMudarStatus,
};
