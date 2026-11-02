// scripts/migrate.js - Cria/atualiza as tabelas no Turso
//
// O Worker não roda initDatabase() no boot (cada requisição seria um boot, e
// cada query conta no limite de subrequests). Rode este script sempre que o
// schema mudar, antes do deploy:
//
//   TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... node scripts/migrate.js
//
// Ou coloque as variáveis no backend/.env.
require("dotenv").config();

if (!process.env.TURSO_DATABASE_URL) {
  console.error("Defina TURSO_DATABASE_URL (e TURSO_AUTH_TOKEN) antes de migrar.");
  process.exit(1);
}

const { db, initDatabase } = require("../database");

async function main() {
  await initDatabase();

  // O cron do Worker busca os registros agendados a cada minuto. Sem índice,
  // cada busca leria a tabela inteira (e o Turso cobra por linha lida).
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_entregas_status ON entregas (status)",
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_lembretes_status ON lembretes (status)",
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_entregas_data ON entregas (data)",
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_itens_pedido_entrega ON itens_pedido (entrega_id)",
  );

  console.log("Migração concluída");
}

main().catch((error) => {
  console.error("Erro na migração:", error);
  process.exit(1);
});
