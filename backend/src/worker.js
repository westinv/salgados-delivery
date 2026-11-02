// worker.js - Entrada do Cloudflare Worker
//
// fetch: rotas da API (o frontend vem dos static assets, ver wrangler.toml)
// scheduled: Cron Triggers que substituem os setTimeout/setInterval do Express
import app from "./app.js";
import { executarCron } from "./scheduler.js";

export default {
  fetch: app.fetch,

  scheduled(controller, env, ctx) {
    ctx.waitUntil(executarCron(controller.cron));
  },
};
