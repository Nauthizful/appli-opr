import React, { useEffect, useRef, useState } from 'react';
import { Bot, Dices, ScrollText } from 'lucide-react';
import type { CombatLogCategory, CombatLogEntry } from '../engine/types';

interface CombatLogProps {
  entries: CombatLogEntry[];
}

export const CombatLog: React.FC<CombatLogProps> = ({ entries }) => {
  const [filter, setFilter] = useState<'all' | 'ai' | 'combat' | 'morale'>('all');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length]);

  const filtered = entries.filter((e) => {
    if (filter === 'all') return true;
    if (filter === 'ai') return e.category === 'ai';
    if (filter === 'combat') return e.category === 'combat' || e.category === 'spell';
    if (filter === 'morale') return e.category === 'morale' || e.category === 'objective';
    return true;
  });

  const badgeStyle = (cat: CombatLogCategory): string => {
    switch (cat) {
      case 'ai':
        return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
      case 'combat':
        return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
      case 'morale':
        return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
      case 'spell':
        return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
      case 'objective':
        return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
      case 'movement':
        return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
      default:
        return 'bg-slate-800 text-slate-300 border-slate-700';
    }
  };

  return (
    <aside className="w-80 shrink-0 bg-slate-900/90 border-l border-slate-800 flex flex-col h-full overflow-hidden">
      <div className="p-3 border-b border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
            <ScrollText className="w-3.5 h-3.5 text-amber-400" />
            Journal de Combat
          </h2>
          <span className="text-[10px] font-mono text-slate-500">{entries.length} entrées</span>
        </div>

        <div className="grid grid-cols-4 gap-1 bg-slate-950 p-1 rounded-lg">
          {(
            [
              ['all', 'Tous'],
              ['ai', 'IA'],
              ['combat', 'Combats'],
              ['morale', 'Moral'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`py-1 rounded text-[11px] font-medium transition ${
                filter === id
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filtered.map((entry) => (
          <div
            key={entry.id}
            className={`rounded-lg border p-2 text-xs ${
              entry.category === 'ai'
                ? 'bg-sky-950/30 border-sky-500/30'
                : entry.category === 'system'
                  ? 'bg-slate-950 border-slate-700/80'
                  : 'bg-slate-950/60 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-1 mb-1">
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase ${badgeStyle(entry.category)}`}
              >
                {entry.category === 'ai' && <Bot className="w-2.5 h-2.5" />}
                {entry.category}
              </span>
              <span className="text-[10px] font-mono text-slate-500">R{entry.round}</span>
            </div>

            <div className="text-slate-200 leading-snug">{entry.message}</div>

            {entry.details && entry.details.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 pl-2 border-l border-slate-700/80 text-[11px] text-slate-400">
                {entry.details.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}

            {entry.dice && entry.dice.length > 0 && (
              <div className="mt-2 space-y-1">
                {entry.dice.map((dr, di) => (
                  <div key={di} className="bg-slate-900/90 rounded p-1.5 border border-slate-800">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1 mb-1">
                      <Dices className="w-3 h-3 text-amber-400" />
                      <span>{dr.label}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {dr.rolls.map((r, ri) => {
                        const hit =
                          dr.target !== undefined ? r === 6 || (r !== 1 && r >= dr.target) : false;
                        return (
                          <span
                            key={ri}
                            className={`w-5 h-5 inline-flex items-center justify-center rounded font-mono text-[11px] font-bold ${
                              r === 6
                                ? 'bg-amber-500/25 text-amber-300 border border-amber-500/60'
                                : r === 1
                                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50'
                                  : hit
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                            }`}
                          >
                            {r}
                          </span>
                        );
                      })}
                      {dr.rerolled && dr.rerolled.length > 0 && (
                        <span className="text-[10px] text-slate-400 self-center ml-1">
                          (relancés : {dr.rerolled.join(', ')})
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
    </aside>
  );
};
