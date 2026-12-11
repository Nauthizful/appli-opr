import React, { useState } from 'react';
import { BookOpen, Search, X } from 'lucide-react';
import { SPECIAL_RULE_DESCRIPTIONS } from '../engine/ruleHelpers';
import { ALL_SPELLS } from '../engine/spells';

interface RulesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RulesModal: React.FC<RulesModalProps> = ({ isOpen, onClose }) => {
  const [query, setQuery] = useState('');

  if (!isOpen) return null;

  const q = query.trim().toLowerCase();
  const rulesEntries = Object.entries(SPECIAL_RULE_DESCRIPTIONS).filter(
    ([k, v]) => !q || k.toLowerCase().includes(q) || v.toLowerCase().includes(q),
  );
  const spellEntries = ALL_SPELLS.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-slate-100">
              Aide-Mémoire GFF v3.6.1 &amp; Sorts des Factions
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-slate-800 bg-slate-950/50">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher une règle spéciale ou un sort..."
              className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-100 outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 mb-2">
              Règles Spéciales ({rulesEntries.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {rulesEntries.map(([name, desc]) => (
                <div
                  key={name}
                  className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 text-xs"
                >
                  <div className="font-bold text-slate-100">{name}</div>
                  <div className="text-slate-400 mt-0.5 leading-snug">{desc}</div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400 mb-2">
              Sorts des Armées ({spellEntries.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {spellEntries.map((sp) => (
                <div
                  key={sp.id}
                  className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-100">
                      {sp.name} ({sp.cost})
                    </span>
                    <span className="text-[10px] uppercase text-slate-400">
                      {sp.faction === 'plague_disciples' ? 'Plague' : 'Alien Hives'} • {sp.range}&quot;
                    </span>
                  </div>
                  <div className="text-slate-400 mt-0.5 leading-snug">{sp.description}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
