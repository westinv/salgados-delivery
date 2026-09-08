import { useCallback, useEffect, useState } from "react";
import { useData } from "../context/DataContext";
import { useLocalStorageNumber } from "../hooks/useLocalStorageNumber";
import { ProportionBar } from "../components/ProportionBar";
import { Spinner } from "../components/Spinner";
import { formatShortDatePtBR } from "../utils/date";
import * as api from "../api/client";
import type { RelatorioResponse } from "../types";

type Periodo = "hoje" | "semana" | "mes" | "mes-especifico";

const PERIOD_CHIPS: { key: Periodo; label: string }[] = [
  { key: "hoje", label: "Hoje" },
  { key: "semana", label: "7 dias" },
  { key: "mes", label: "Este mês" },
  { key: "mes-especifico", label: "Escolher" },
];

const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

const ANOS_DISPONIVEIS = 4;

function formatCurrencyBRL(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function chipClass(ativo: boolean, extra = "") {
  return `text-center rounded-chip font-bold border-[1.5px] transition-colors ${extra} ${
    ativo
      ? "bg-primary border-primary text-white"
      : "bg-surface border-border text-ink-soft"
  }`;
}

// Barra cinza no lugar do número enquanto o primeiro relatório não chega.
function Skeleton({ className }: { className: string }) {
  return <div className={`bg-current opacity-15 rounded animate-pulse ${className}`} />;
}

export function Relatorios() {
  const { estoqueItems } = useData();
  const [threshold, setThreshold] = useLocalStorageNumber("limiteEstoque", 10);
  const [periodo, setPeriodo] = useState<Periodo>("hoje");
  const now = new Date();
  const [mes, setMes] = useState(now.getMonth() + 1);
  const [ano, setAno] = useState(now.getFullYear());

  const [relatorio, setRelatorio] = useState<RelatorioResponse | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  // Muda a cada "tentar de novo" para refazer a busca com os mesmos filtros.
  const [tentativa, setTentativa] = useState(0);

  const escolhendoMes = periodo === "mes-especifico";

  useEffect(() => {
    // Trocar de período rápido demais fazia a resposta antiga chegar depois da
    // nova e sobrescrever a tela. Esta flag descarta o resultado obsoleto.
    let cancelado = false;
    setCarregando(true);
    setErro(false);

    api
      .relatorios({
        periodo,
        mes: escolhendoMes ? mes : undefined,
        ano: escolhendoMes ? ano : undefined,
      })
      .then((r) => {
        if (cancelado) return;
        setRelatorio(r);
      })
      .catch(() => {
        if (cancelado) return;
        setErro(true);
      })
      .finally(() => {
        if (!cancelado) setCarregando(false);
      });

    return () => {
      cancelado = true;
    };
  }, [periodo, mes, ano, escolhendoMes, tentativa]);

  const recarregar = useCallback(() => setTentativa((t) => t + 1), []);

  const estoqueBaixo = estoqueItems.filter((i) => i.quantidade <= threshold);
  const maxRanked = relatorio?.maisVendidos[0]?.quantidade || 1;
  const primeiraCarga = carregando && !relatorio;

  // Enquanto recarrega, os números antigos ficam apagados para ela não os ler
  // como se fossem do período que acabou de escolher.
  const dimClass = carregando && relatorio ? "opacity-40" : "";

  const intervaloLabel = relatorio
    ? relatorio.intervalo.inicio === relatorio.intervalo.fim
      ? formatShortDatePtBR(relatorio.intervalo.inicio, true)
      : `${formatShortDatePtBR(relatorio.intervalo.inicio)} a ${formatShortDatePtBR(relatorio.intervalo.fim, true)}`
    : "";

  return (
    <div className="flex-1 p-5">
      <div className="text-2xl font-extrabold leading-tight">Relatórios</div>

      <div className="flex items-center gap-2 h-6 mb-3.5 text-[15px] text-muted">
        {carregando ? (
          <>
            <Spinner className="w-4 h-4 text-primary" />
            <span>Carregando…</span>
          </>
        ) : erro ? (
          <span className="text-danger font-semibold">
            Não foi possível carregar
          </span>
        ) : (
          <span>{intervaloLabel}</span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {PERIOD_CHIPS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setPeriodo(p.key)}
            aria-pressed={periodo === p.key}
            className={chipClass(periodo === p.key, "py-3 text-sm")}
          >
            {p.key === "mes-especifico" && escolhendoMes
              ? `${MESES[mes - 1].slice(0, 3)}/${ano}`
              : p.label}
          </button>
        ))}
      </div>

      {escolhendoMes && (
        <div className="mt-3 bg-surface rounded-card p-3.5 shadow-card">
          <div className="grid grid-cols-3 gap-1.5">
            {MESES.map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => setMes(i + 1)}
                aria-pressed={mes === i + 1}
                className={chipClass(mes === i + 1, "py-2.5 text-[13px]")}
              >
                {label.slice(0, 3)}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-1.5 mt-2.5">
            {Array.from(
              { length: ANOS_DISPONIVEIS },
              (_, i) => now.getFullYear() - (ANOS_DISPONIVEIS - 1 - i),
            ).map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setAno(y)}
                aria-pressed={ano === y}
                className={chipClass(ano === y, "py-2.5 text-sm")}
              >
                {y}
              </button>
            ))}
          </div>
        </div>
      )}

      {erro && (
        <div className="bg-danger-card border-[1.5px] border-danger-border rounded-card p-4.5 mt-5 text-center">
          <div className="text-danger text-[15px] font-semibold">
            Não deu para carregar o relatório.
          </div>
          <button
            type="button"
            onClick={recarregar}
            className="mt-3 px-5 py-3 rounded-chip bg-primary text-white text-[15px] font-bold"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {!erro && (
        <div className={`transition-opacity ${dimClass}`} aria-busy={carregando}>
          <div className="bg-success-text rounded-card-lg p-5 mt-5 text-white">
            <div className="text-sm opacity-85">Total em vendas</div>
            <div className="text-[34px] font-extrabold leading-tight mt-1">
              {primeiraCarga ? (
                <Skeleton className="h-9 w-48 my-1" />
              ) : (
                formatCurrencyBRL(relatorio?.totalVendas || 0)
              )}
            </div>
            <div className="flex gap-6 mt-4">
              <div>
                <div className="text-[13px] opacity-85">Entregas concluídas</div>
                <div className="text-[22px] font-extrabold">
                  {primeiraCarga ? (
                    <Skeleton className="h-6 w-10 my-0.5" />
                  ) : (
                    (relatorio?.totalEntregas ?? 0)
                  )}
                </div>
              </div>
              <div>
                <div className="text-[13px] opacity-85">Salgados entregues</div>
                <div className="text-[22px] font-extrabold">
                  {primeiraCarga ? (
                    <Skeleton className="h-6 w-14 my-0.5" />
                  ) : (
                    (relatorio?.totalSalgados ?? 0)
                  )}
                </div>
              </div>
            </div>
            <div className="text-xs opacity-80 mt-3.5">
              Calculado pelo preço de cada item no estoque
            </div>
          </div>

          <div className="bg-surface rounded-card-lg p-4.5 mt-4 shadow-card">
            <div className="text-[17px] font-extrabold mb-3.5">Mais vendidos</div>
            <div className="flex flex-col gap-3.5">
              {primeiraCarga && <Skeleton className="h-5 w-full" />}
              {!primeiraCarga && (relatorio?.maisVendidos.length ?? 0) === 0 && (
                <div className="text-muted text-[15px]">
                  Nenhuma entrega concluída nesse período.
                </div>
              )}
              {relatorio?.maisVendidos.map((item, i) => (
                <div key={item.nome}>
                  <div className="flex items-center gap-2.5">
                    <div className="w-[26px] h-[26px] rounded-full bg-primary-tint-2 text-primary-dark flex items-center justify-center text-[13px] font-extrabold">
                      {i + 1}
                    </div>
                    <div className="flex-1 text-base font-semibold capitalize">
                      {item.nome}
                    </div>
                    <div className="text-[17px] font-extrabold text-primary-dark">
                      {item.quantidade}
                    </div>
                  </div>
                  <div className="mt-2">
                    <ProportionBar value={item.quantidade} max={maxRanked} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-surface rounded-card-lg p-4.5 mt-4 shadow-card">
            <div className="text-[17px] font-extrabold mb-1.5">
              Entregas por dia
            </div>
            {primeiraCarga && <Skeleton className="h-5 w-full mt-3" />}
            {!primeiraCarga && (relatorio?.porDia.length ?? 0) === 0 && (
              <div className="text-muted text-[15px] mt-2">
                Nenhuma entrega nesse período.
              </div>
            )}
            {relatorio?.porDia.map((d) => (
              <div
                key={d.dataOriginal}
                className="flex items-center justify-between gap-3 py-3.5 border-b border-divider-2 last:border-b-0"
              >
                <div className="text-base font-semibold">{d.data}</div>
                <div className="text-sm text-primary-dark font-bold">
                  {d.quantidade} {d.quantidade === 1 ? "entrega" : "entregas"} ·{" "}
                  {d.salgados} salgados
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-surface rounded-card-lg p-4.5 mt-4 shadow-card">
        <div className="text-[17px] font-extrabold mb-2.5">Estoque baixo</div>
        {estoqueBaixo.length === 0 ? (
          <div className="text-base font-bold text-success-text leading-snug">
            Todos os itens com estoque bom
          </div>
        ) : (
          <div className="text-base font-bold text-danger leading-snug">
            {estoqueBaixo.map((i) => `${i.nome}: ${i.quantidade}`).join(" · ")}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 mt-4 pt-4 border-t border-divider-2">
          <div className="text-[15px] text-ink-soft">
            Avisar quando ficar abaixo de
          </div>
          <input
            type="number"
            min={0}
            step={50}
            value={threshold}
            onChange={(e) =>
              setThreshold(Math.max(0, parseInt(e.target.value) || 0))
            }
            className="w-24 box-border p-3 text-[17px] font-bold text-center border-[1.5px] border-border rounded-chip bg-surface text-ink"
          />
        </div>
      </div>
    </div>
  );
}
