export function Header({
  showMenuButton,
  onMenuOpen,
  hint,
  onRefresh,
  refreshing,
}: {
  showMenuButton: boolean;
  onMenuOpen: () => void;
  hint: string;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <div className="bg-header text-white px-4 pb-3.5 pt-[calc(14px+env(safe-area-inset-top))] flex items-center gap-3 sticky top-0 z-20">
      {showMenuButton && (
        <button
          type="button"
          onClick={onMenuOpen}
          className="w-11 h-11 rounded-chip bg-white/10 flex flex-col items-center justify-center gap-1 shrink-0"
          aria-label="Abrir menu"
        >
          <span className="w-[18px] h-0.5 bg-white" />
          <span className="w-[18px] h-0.5 bg-white" />
          <span className="w-[18px] h-0.5 bg-white" />
        </button>
      )}
      <div className="text-lg font-bold flex-1">Simone Salgados</div>
      <div className="text-[13px] text-[#C9B8A6]">{hint}</div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        className="w-11 h-11 rounded-chip bg-white/10 flex items-center justify-center shrink-0 disabled:opacity-60"
        aria-label="Atualizar dados"
        title="Atualizar"
      >
        <svg
          viewBox="0 0 24 24"
          className={`w-5 h-5 ${refreshing ? "animate-spin" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 11a8 8 0 1 0-.6 4" />
          <polyline points="20 4 20 11 13 11" />
        </svg>
      </button>
    </div>
  );
}
