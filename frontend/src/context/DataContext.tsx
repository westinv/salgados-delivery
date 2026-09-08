import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as api from "../api/client";
import type {
  Entrega,
  EstoqueItem,
  EstoqueLogEntry,
  Lembrete,
  LembreteMensal,
} from "../types";

interface DataContextValue {
  entregas: Entrega[];
  estoqueItems: EstoqueItem[];
  estoqueLog: EstoqueLogEntry[];
  lembretes: Lembrete[];
  lembretesMensais: LembreteMensal[];
  loading: boolean;
  refreshing: boolean;
  reloadEntregas: () => Promise<void>;
  reloadEstoque: () => Promise<void>;
  reloadLembretes: () => Promise<void>;
  reloadLembretesMensais: () => Promise<void>;
  reloadAll: () => Promise<void>;
  refreshAll: () => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);

// Ao voltar para a aba, só recarrega se os dados já tiverem essa idade — evita
// uma rajada de requisições quando ela alterna entre abas rapidamente.
const STALE_AFTER_MS = 30_000;

export function DataProvider({ children }: { children: ReactNode }) {
  const [entregas, setEntregas] = useState<Entrega[]>([]);
  const [estoqueItems, setEstoqueItems] = useState<EstoqueItem[]>([]);
  const [estoqueLog, setEstoqueLog] = useState<EstoqueLogEntry[]>([]);
  const [lembretes, setLembretes] = useState<Lembrete[]>([]);
  const [lembretesMensais, setLembretesMensais] = useState<LembreteMensal[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const loadedAtRef = useRef(0);
  const inFlightRef = useRef(false);

  const reloadEntregas = useCallback(async () => {
    setEntregas(await api.listarEntregas());
  }, []);
  // Toda movimentação de estoque gera uma linha no log, então os dois andam juntos.
  const reloadEstoque = useCallback(async () => {
    const [itens, log] = await Promise.all([
      api.listarEstoque(),
      api.estoqueLog(),
    ]);
    setEstoqueItems(itens);
    setEstoqueLog(log);
  }, []);
  const reloadLembretes = useCallback(async () => {
    setLembretes(await api.listarLembretes());
  }, []);
  const reloadLembretesMensais = useCallback(async () => {
    setLembretesMensais(await api.listarLembretesMensais());
  }, []);

  const reloadAll = useCallback(async () => {
    await Promise.all([
      reloadEntregas(),
      reloadEstoque(),
      reloadLembretes(),
      reloadLembretesMensais(),
    ]);
    loadedAtRef.current = Date.now();
  }, [reloadEntregas, reloadEstoque, reloadLembretes, reloadLembretesMensais]);

  // Recarrega tudo mostrando o spinner do cabeçalho. Se a rede falhar, mantém
  // os dados que já estão na tela em vez de esvaziar.
  const refreshAll = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRefreshing(true);
    try {
      await reloadAll();
    } catch {
      // Sem rede ou servidor fora: segue com os dados atuais.
    } finally {
      inFlightRef.current = false;
      setRefreshing(false);
    }
  }, [reloadAll]);

  useEffect(() => {
    setLoading(true);
    reloadAll().finally(() => setLoading(false));
  }, [reloadAll]);

  // O site fica aberto o dia inteiro, então ao voltar para a aba (ou quando a
  // internet volta) os dados podem estar velhos. Atualiza sozinho nesses casos.
  useEffect(() => {
    function refreshIfStale() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - loadedAtRef.current < STALE_AFTER_MS) return;
      void refreshAll();
    }
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("online", refreshIfStale);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("online", refreshIfStale);
    };
  }, [refreshAll]);

  return (
    <DataContext.Provider
      value={{
        entregas,
        estoqueItems,
        estoqueLog,
        lembretes,
        lembretesMensais,
        loading,
        refreshing,
        reloadEntregas,
        reloadEstoque,
        reloadLembretes,
        reloadLembretesMensais,
        reloadAll,
        refreshAll,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData must be used within DataProvider");
  return ctx;
}
