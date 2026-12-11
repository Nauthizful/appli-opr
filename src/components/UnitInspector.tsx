import React, { useState } from 'react';
import { Crosshair, Heart, Shield, Sparkles, Swords } from 'lucide-react';
import {
  formatRule,
  getAliveModels,
  getEffectiveUnitRules,
  getSpecialRuleDescription,
  getUnitCasterLevel,
  getWeaponDisplayAp,
} from '../engine/ruleHelpers';
import type { GameState, UnitState } from '../engine/types';

interface UnitInspectorProps {
  state: GameState;
  selectedUnitId: string | null;
  onSelectUnit: (unitId: string) => void;
}

export const UnitInspector: React.FC<UnitInspectorProps> = ({
  state,
  selectedUnitId,
  onSelectUnit,
}) => {
  const [rosterTab, setRosterTab] = useState<'p1' | 'p2'>('p1');
  const selectedUnit =
    state.units.find((u) => u.id === selectedUnitId) ??
    state.units.find((u) => u.id === state.activeUnit?.unitId) ??
    state.units[0] ??
    null;

  const rosterUnits = state.units.filter((u) => u.owner === rosterTab);

  const renderUnitRosterCard = (u: UnitState) => {
    const alive = getAliveModels(u);
    const dead = alive.length === 0;
    const isSel = selectedUnit?.id === u.id;
    const isActive = state.activeUnit?.unitId === u.id;
    const totalHp = u.models.reduce((s, m) => s + m.tough, 0);
    const remHp = u.models.reduce((s, m) => (m.alive ? s + Math.max(0, m.tough - m.wounds) : s), 0);

    return (
      <button
        key={u.id}
        type="button"
        onClick={() => onSelectUnit(u.id)}
        className={`w-full text-left px-2.5 py-2 rounded-lg border transition ${
          dead
            ? 'opacity-40 bg-slate-900/40 border-slate-800/60'
            : isActive
              ? 'bg-amber-500/15 border-amber-500/60'
              : isSel
                ? 'bg-slate-800/90 border-slate-500'
                : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="text-xs font-semibold text-slate-100 truncate">
            {u.name} [{u.startingSize}]
          </span>
          <span className="text-[10px] font-mono text-slate-400 shrink-0">
            {remHp}/{totalHp} PV
          </span>
        </div>
        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
          <span className="text-[10px] text-slate-400">
            Q{u.quality}+ D{u.defense}+
          </span>
          {!u.deployed && !dead && (
            <span className="px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 text-[10px]">
              {u.reserveType === 'none' ? 'À déployer' : u.reserveType.toUpperCase()}
            </span>
          )}
          {u.shaken && !dead && (
            <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[10px] font-medium">
              Shaken
            </span>
          )}
          {u.fatigued && !dead && (
            <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 text-[10px]">
              Fatigued
            </span>
          )}
          {u.activated && !dead && (
            <span className="px-1.5 py-0.2 rounded bg-slate-700 text-slate-300 text-[10px]">
              Activée
            </span>
          )}
          {dead && (
            <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 text-[10px]">
              Détruite
            </span>
          )}
        </div>
      </button>
    );
  };

  // Deduplicate weapons for clean datasheet display
  const uniqueWeapons = (() => {
    if (!selectedUnit) return [];
    const map = new Map<string, { weapon: UnitState['models'][0]['weapons'][0]; count: number }>();
    const alive = getAliveModels(selectedUnit);
    const list = alive.length > 0 ? alive : selectedUnit.models;
    for (const m of list) {
      for (const w of m.weapons) {
        const key = `${w.name}|${w.range}|${w.attacks}|${w.ap}|${w.rules.map(formatRule).join(',')}`;
        const prev = map.get(key);
        if (prev) prev.count += 1;
        else map.set(key, { weapon: w, count: 1 });
      }
    }
    return Array.from(map.values());
  })();

  return (
    <aside className="w-80 shrink-0 bg-slate-900/90 border-r border-slate-800 flex flex-col h-full overflow-hidden">
      {/* Roster Section */}
      <div className="p-3 border-b border-slate-800">
        <div className="grid grid-cols-2 gap-1 bg-slate-950 p-1 rounded-lg mb-2">
          <button
            type="button"
            onClick={() => setRosterTab('p1')}
            className={`py-1 px-2 rounded text-xs font-semibold transition ${
              rosterTab === 'p1'
                ? 'bg-lime-500/20 text-lime-300 border border-lime-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {state.p1Name}
          </button>
          <button
            type="button"
            onClick={() => setRosterTab('p2')}
            className={`py-1 px-2 rounded text-xs font-semibold transition ${
              rosterTab === 'p2'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {state.p2Name}
          </button>
        </div>

        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
          {rosterUnits.map(renderUnitRosterCard)}
        </div>
      </div>

      {/* Selected Unit Datasheet */}
      {selectedUnit && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <span
                  className={`inline-block text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded mb-1 ${
                    selectedUnit.owner === 'p1'
                      ? 'bg-lime-500/20 text-lime-300'
                      : 'bg-sky-500/20 text-sky-300'
                  }`}
                >
                  {selectedUnit.owner === 'p1' ? state.p1Name : state.p2Name}
                </span>
                <h3 className="text-sm font-bold text-slate-100 leading-tight">
                  {selectedUnit.name}{' '}
                  <span className="text-slate-400 font-normal">[{selectedUnit.startingSize}]</span>
                </h3>
              </div>
              <span className="text-xs font-mono text-amber-400 shrink-0">{selectedUnit.cost} pts</span>
            </div>

            {/* Stat Strip */}
            <div className="grid grid-cols-4 gap-1.5 mt-2.5">
              <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-1.5 text-center">
                <div className="text-[10px] text-slate-400 flex items-center justify-center gap-0.5">
                  <Crosshair className="w-2.5 h-2.5" /> Qua
                </div>
                <div className="text-sm font-bold text-slate-100">{selectedUnit.quality}+</div>
              </div>
              <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-1.5 text-center">
                <div className="text-[10px] text-slate-400 flex items-center justify-center gap-0.5">
                  <Shield className="w-2.5 h-2.5" /> Def
                </div>
                <div className="text-sm font-bold text-slate-100">{selectedUnit.defense}+</div>
              </div>
              <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-1.5 text-center">
                <div className="text-[10px] text-slate-400 flex items-center justify-center gap-0.5">
                  <Heart className="w-2.5 h-2.5" /> Tough
                </div>
                <div className="text-sm font-bold text-slate-100">{selectedUnit.models[0]?.tough ?? 1}</div>
              </div>
              <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-1.5 text-center">
                <div className="text-[10px] text-slate-400 flex items-center justify-center gap-0.5">
                  <Sparkles className="w-2.5 h-2.5" /> Sorts
                </div>
                <div className="text-sm font-bold text-sky-300">
                  {getUnitCasterLevel(selectedUnit, state) > 0 ? selectedUnit.spellTokens : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Model HP Breakdown */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Figurines ({getAliveModels(selectedUnit).length}/{selectedUnit.startingSize})
            </div>
            <div className="space-y-1">
              {selectedUnit.models.map((m, idx) => {
                const rem = m.alive ? Math.max(0, m.tough - m.wounds) : 0;
                return (
                  <div
                    key={m.id}
                    className="flex items-center gap-2 bg-slate-950/60 px-2 py-1 rounded border border-slate-800/80 text-xs"
                  >
                    <span className="text-slate-400 font-mono w-5">#{idx + 1}</span>
                    <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          rem / m.tough > 0.5
                            ? 'bg-emerald-500'
                            : rem > 0
                              ? 'bg-amber-500'
                              : 'bg-rose-600'
                        }`}
                        style={{ width: `${(rem / m.tough) * 100}%` }}
                      />
                    </div>
                    <span className="font-mono text-[11px] text-slate-300">
                      {m.alive ? `${rem}/${m.tough}` : 'KO'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Weapons */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1">
              <Swords className="w-3 h-3" /> Armement
            </div>
            <div className="space-y-1.5">
              {uniqueWeapons.map(({ weapon, count }, idx) => {
                const ap = getWeaponDisplayAp(weapon);
                return (
                  <div
                    key={idx}
                    className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 text-xs"
                  >
                    <div className="flex items-center justify-between font-medium text-slate-100">
                      <span>
                        {count > 1 ? `${count}x ` : ''}
                        {weapon.name}
                      </span>
                      <span className="font-mono text-amber-300 text-[11px]">
                        {weapon.range > 0 ? `${weapon.range}"` : 'Mêlée'} • A{weapon.attacks}
                        {ap > 0 ? ` • AP(${ap})` : ''}
                      </span>
                    </div>
                    {weapon.rules.filter((r) => r.name.toLowerCase() !== 'ap').length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {weapon.rules
                          .filter((r) => r.name.toLowerCase() !== 'ap')
                          .map((r, ri) => (
                            <span
                              key={ri}
                              title={getSpecialRuleDescription(r.name)}
                              className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] cursor-help border border-slate-700/70"
                            >
                              {formatRule(r)}
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Special Rules */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Règles Spéciales
            </div>
            <div className="flex flex-wrap gap-1">
              {getEffectiveUnitRules(selectedUnit, state).map((r, i) => (
                <span
                  key={i}
                  title={getSpecialRuleDescription(r.name)}
                  className="px-2 py-0.5 rounded-md bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-[11px] border border-slate-700 cursor-help"
                >
                  {formatRule(r)}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
