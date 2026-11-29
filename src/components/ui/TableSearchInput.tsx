import { Search, X } from 'lucide-react';

interface TableSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  count?: number;
  total?: number;
  title?: string;
}

export function TableSearchInput({
  value,
  onChange,
  placeholder = 'Pesquisar na tabela...',
  className = 'w-full sm:w-64',
  count,
  total,
  title,
}: TableSearchInputProps) {
  const hasValue = value.trim().length > 0;

  return (
    <div
      title={title}
      className={`relative flex items-center bg-white dark:bg-[#0c1520] border border-slate-300 dark:border-[#222f3e] focus-within:border-[#0284c7] rounded h-7 px-2 gap-1.5 transition-colors ${className}`}
    >
      <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-w-0 bg-transparent text-xs font-mono text-foreground placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-hidden"
      />
      {hasValue && typeof count === 'number' && typeof total === 'number' && (
        <span className="text-[10px] font-mono font-semibold text-[#0284c7] dark:text-sky-400 tabular-nums shrink-0">
          {count}/{total}
        </span>
      )}
      {hasValue && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Limpar pesquisa"
          className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#1a2c40] text-slate-500 dark:text-slate-400 hover:text-foreground cursor-pointer shrink-0"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}
