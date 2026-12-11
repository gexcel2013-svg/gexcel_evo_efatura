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
      className={`relative flex items-center bg-white dark:bg-[#15181f] border-[1.5px] border-sky-500/80 dark:border-sky-500/75 focus-within:border-[#0284c7] dark:focus-within:border-sky-400 focus-within:ring-2 focus-within:ring-sky-500/25 shadow-xs rounded-lg h-8 px-2.5 gap-1.5 transition-colors ${className}`}
    >
      <Search className="w-3.5 h-3.5 text-[#0284c7] dark:text-sky-400 shrink-0" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && hasValue) {
            e.stopPropagation();
            onChange('');
          }
        }}
        placeholder={placeholder}
        className="w-full min-w-0 bg-transparent text-xs font-mono text-foreground placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-hidden"
      />
      {hasValue && typeof count === 'number' && typeof total === 'number' && (
        <span className="text-[10.5px] font-mono font-bold text-[#0369a1] dark:text-sky-300 bg-sky-50 dark:bg-[#102d40] border border-sky-300 dark:border-sky-700 px-1.5 py-0.5 rounded tabular-nums shrink-0 leading-none">
          {count}/{total}
        </span>
      )}
      {hasValue && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Limpar pesquisa (Esc)"
          className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#293140] text-slate-500 dark:text-slate-400 hover:text-foreground cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
