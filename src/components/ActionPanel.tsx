import React, { useState } from 'react';
import {
  Bot,
  Crosshair,
  Flame,
  Footprints,
  HeartPulse,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Swords,
  Target,
  Zap,
} from 'lucide-react';
import { calculateExpectedDamage } from '../engine/combat';
import { canUnitChargeTarget, edgeDist, getUnitMaxMove, hasModelLineOfSight } from '../engine/geometry';
import {
  getAliveModels,
  getModelEffectiveWeapons,
  getUnitCasterLevel,
  getUnitRuleValue,
  hasRule,
  unitHasRule,
} from '../engine/ruleHelpers';
import { canCasterTargetUnit, getSpellsForFaction } from '../engine/spells';
import type { GameAction, GameState, ShootingAssignment, UnitState } from '../engine/types';

interface ActionPanelProps {
  state: GameState;
  pendingDeployUnitId: string | null;
  onSelectPendingDeployUnit: (unitId: string | null) => void;
  onDispatch: (action: GameAction) => void;
  onOpenNewGame: () => void;
  onSelectUnit: (unitId: string) => void;
}

export const ActionPanel: React.FC<ActionPanelProps> = ({
  state,
  pendingDeployUnitId,
  onSelectPendingDeployUnit,
  onDispatch,
  onOpenNewGame,
  onSelectUnit,
}) => {
  const [selectedSpellId, setSelectedSpellId] = useState<string>('');
  const [spellTargets, setSpellTargets] = useState<string[]>([]);
  const [boostCasterIds, setBoostCasterIds] = useState<string[]>([]);
  const [counterCasterIds, setCounterCasterIds] = useState<string[]>([]);
  const [splitWeaponsMode, setSplitWeaponsMode] = useState(false);
  const [weaponTargetMap, setWeaponTargetMap] = useState<Record<string, string>>({});

  const isAiTurn = state.mode === 'ai' && state.activePlayer === 'p2' && state.phase !== 'GAME_OVER';
  const activePlayerLabel = state.activePlayer === 'p1' ? state.p1Name : state.p2Name;

  if (state.phase === 'GAME_OVER') {
    const p1Score = state.objectives.filter((o) => o.owner === 'p1').length;
    const p2Score = state.objectives.filter((o) => o.owner === 'p2').length;
    return (
      <div className="bg-slate-900/95 border-t border-slate-800 p-3 flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-amber-400">
            Fin de Partie — Round {state.round}/{state.maxRounds}
          </div>
          <div className="text-sm font-bold text-slate-100 mt-0.5">{state.winReason}</div>
          <div className="text-xs text-slate-400">
            Score final : {state.p1Name} ({p1Score}) vs {state.p2Name} ({p2Score})
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenNewGame}
          className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
        >
          Nouvelle Partie
        </button>
      </div>
    );
  }

  if (isAiTurn) {
    return (
      <div className="bg-slate-900/95 border-t border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-sky-500/20 text-sky-300 animate-pulse">
            <Bot className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-sky-300">Tour de l'IA ({state.p2Name})</div>
            <div className="text-xs text-slate-400">Évaluation utilitaire des objectifs, tirs et charges en cours...</div>
          </div>
        </div>
      </div>
    );
  }

  // Phase: OBJECTIVE_PLACEMENT
  if (state.phase === 'OBJECTIVE_PLACEMENT') {
    return (
      <div className="bg-slate-900/95 border-t border-slate-800 px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
            <Target className="w-3.5 h-3.5" />
            Placement des Objectifs ({state.objectives.length}/{state.totalObjectivesToPlace}) — Tour de {activePlayerLabel}
          </div>
          <div className="text-xs text-slate-400 mt-0.5">
            Cliquez sur la carte hors zones de déploiement (12&quot;) et à plus de 9&quot; des autres pions.
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDispatch({ type: 'AUTO_PLACE_OBJECTIVES' })}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-200 transition shrink-0"
        >
          Placement Automatique
        </button>
      </div>
    );
  }

  // Phase: DEPLOYMENT / SCOUT / AMBUSH
  if (
    state.phase === 'DEPLOYMENT' ||
    state.phase === 'SCOUT_DEPLOYMENT' ||
    state.phase === 'AMBUSH_DEPLOYMENT'
  ) {
    const isScout = state.phase === 'SCOUT_DEPLOYMENT';
    const isAmbush = state.phase === 'AMBUSH_DEPLOYMENT';
    const candidates = state.units.filter((u) => {
      if (u.owner !== state.activePlayer || u.deployed || getAliveModels(u).length === 0) return false;
      if (isScout) return u.reserveType === 'scout';
      if (isAmbush) return u.reserveType === 'ambush' && u.ambushDeferredRound !== state.round;
      return u.reserveType === 'none';
    });

    const activeDeploy =
      candidates.find((c) => c.id === pendingDeployUnitId) ?? candidates[0] ?? null;

    const canScout = activeDeploy && unitHasRule(activeDeploy, 'Scout', state);
    const canAmbush =
      activeDeploy &&
      (unitHasRule(activeDeploy, 'Ambush', state) || unitHasRule(activeDeploy, 'Infiltrate', state));

    return (
      <div className="bg-slate-900/95 border-t border-slate-800 px-4 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-emerald-400">
              {isScout
                ? `Déploiement Scout — ${activePlayerLabel}`
                : isAmbush
                  ? `Déploiement Ambush (Round ${state.round}) — ${activePlayerLabel}`
                  : `Déploiement Principal — ${activePlayerLabel}`}
            </div>
            <div className="text-[11px] text-slate-400">
              {isScout
                ? 'Cliquez jusqu’à 9" devant votre zone et à >9" des ennemis non-Scout.'
                : isAmbush
                  ? 'Cliquez à >9" (>3" si Infiltrate) de toute unité ennemie, ou gardez pour plus tard.'
                  : `Cliquez dans la zone de ${state.activePlayer === 'p1' ? 'Sud (36"-48")' : 'Nord (0"-12")'} pour déployer l'unité sélectionnée.`}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {state.phase === 'DEPLOYMENT' && activeDeploy && canScout && (
              <button
                type="button"
                onClick={() =>
                  onDispatch({
                    type: 'TOGGLE_UNIT_RESERVE',
                    unitId: activeDeploy.id,
                    reserveType: 'scout',
                  })
                }
                className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-300 text-xs font-medium"
              >
                Réserver (Scout)
              </button>
            )}
            {state.phase === 'DEPLOYMENT' && activeDeploy && canAmbush && (
              <button
                type="button"
                onClick={() =>
                  onDispatch({
                    type: 'TOGGLE_UNIT_RESERVE',
                    unitId: activeDeploy.id,
                    reserveType: 'ambush',
                  })
                }
                className="px-2.5 py-1 rounded bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/50 text-purple-300 text-xs font-medium"
              >
                Réserver (Ambush)
              </button>
            )}
            {isAmbush && activeDeploy && (
              <button
                type="button"
                onClick={() => onDispatch({ type: 'SKIP_AMBUSH_UNIT', unitId: activeDeploy.id })}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-medium"
              >
                Différer au prochain round
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {candidates.map((u) => {
            const selected = activeDeploy?.id === u.id;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  onSelectPendingDeployUnit(u.id);
                  onSelectUnit(u.id);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                  selected
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                {u.name} [{u.startingSize}]
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Phase: ACTIVATION_SELECT
  if (state.phase === 'ACTIVATION_SELECT') {
    const available = state.units.filter(
      (u) =>
        u.owner === state.activePlayer &&
        u.deployed &&
        !u.activated &&
        getAliveModels(u).length > 0,
    );

    return (
      <div className="bg-slate-900/95 border-t border-slate-800 px-4 py-2.5 space-y-2">
        <div className="text-xs font-bold text-amber-300">
          Round {state.round}/{state.maxRounds} — Sélectionnez une unité à activer ({activePlayerLabel})
        </div>
        <div className="flex flex-wrap gap-1.5">
          {available.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => {
                onSelectUnit(u.id);
                onDispatch({ type: 'SELECT_ACTIVATION_UNIT', unitId: u.id });
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition flex items-center gap-1.5 ${
                u.shaken
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-200 hover:bg-amber-500/25'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
              }`}
            >
              {u.shaken ? (
                <>
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                  <span>{u.name} — Récupérer (Idle)</span>
                </>
              ) : (
                <span>
                  {u.name} [{getAliveModels(u).length}]
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // Phase: MELEE_STRIKEBACK_PROMPT
  if (state.phase === 'MELEE_STRIKEBACK_PROMPT' && state.pendingMelee) {
    const def = state.units.find((u) => u.id === state.pendingMelee!.defenderId);
    const chg = state.units.find((u) => u.id === state.pendingMelee!.chargerId);
    return (
      <div className="bg-slate-900/95 border-t border-rose-500/40 px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold text-rose-400 flex items-center gap-1.5">
            <Swords className="w-4 h-4" />
            Riposte en Mêlée — {def?.name}
          </div>
          <div className="text-xs text-slate-300 mt-0.5">
            {chg?.name} a infligé {state.pendingMelee.chargerWoundsDealt} blessure(s). Voulez-vous riposter ?
            {def?.fatigued
              ? ' (Attention : déjà Fatigued, touche sur 6 uniquement)'
              : ' (Riposter rendra l’unité Fatigued jusqu’à la fin du round)'}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onDispatch({ type: 'RESOLVE_STRIKE_BACK', strikeBack: false })}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-200"
          >
            Ne pas riposter
          </button>
          <button
            type="button"
            onClick={() => onDispatch({ type: 'RESOLVE_STRIKE_BACK', strikeBack: true })}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
          >
            Riposter !
          </button>
        </div>
      </div>
    );
  }

  // Phase: CONSOLIDATION
  if (state.phase === 'CONSOLIDATION' && state.pendingConsolidation) {
    const cu = state.units.find((u) => u.id === state.pendingConsolidation!.unitId);
    return (
      <div className="bg-slate-900/95 border-t border-amber-500/40 px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold text-amber-300">
            Consolidation — {cu?.name} (jusqu’à {state.pendingConsolidation.maxDist}&quot;)
          </div>
          <div className="text-xs text-slate-400">
            Cliquez sur la carte pour avancer jusqu’à 3&quot; puis validez, ou passez cette étape.
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDispatch({ type: 'SKIP_CONSOLIDATION' })}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-200 shrink-0"
        >
          Passer Consolidation
        </button>
      </div>
    );
  }

  // Phase: PUSH_PROMPT
  if (state.phase === 'PUSH_PROMPT' && state.pendingPush) {
    const tu = state.units.find((u) => u.id === state.pendingPush!.targetUnitId);
    return (
      <div className="bg-slate-900/95 border-t border-amber-500/40 px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold text-amber-300">
            Pushing Réussi (Jet : {state.pendingPush.roll} sur 4+) !
          </div>
          <div className="text-xs text-slate-400">
            Cliquez dans les 2&quot; autour de {tu?.name} pour repousser l’unité, ou ignorez.
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDispatch({ type: 'RESOLVE_PUSH', skip: true })}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-200 shrink-0"
        >
          Ne pas pousser
        </button>
      </div>
    );
  }

  // Phase: UNIT_ACTION
  if (state.phase === 'UNIT_ACTION' && state.activeUnit) {
    const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
    if (!unit) return null;

    const ctx = state.activeUnit;
    const isImmobile = unitHasRule(unit, 'Immobile', state);
    const hasVersatileExpert = unitHasRule(unit, 'Versatile Expert', state);
    const hasBounding = Boolean(!ctx.boundingUsed && ctx.boundingMaxDist);
    const enemies = state.units.filter(
      (u) => u.owner !== unit.owner && u.deployed && getAliveModels(u).length > 0,
    );
    const chargeableEnemies = enemies
      .map((e) => ({ enemy: e, info: canUnitChargeTarget(unit, e, state) }))
      .filter((x) => x.info.possible);

    const advanceMax = getUnitMaxMove(unit, 'advance', state).maxMove;
    const rushMax = getUnitMaxMove(unit, 'rush', state).maxMove;

    const spells = getSpellsForFaction(unit.faction);
    const casterLevel = getUnitCasterLevel(unit, state);
    const aliveModels = getAliveModels(unit);
    const nearbyHelperCasters = state.units.filter(
      (u) =>
        u.id !== unit.id &&
        u.deployed &&
        u.spellTokens > 0 &&
        getUnitCasterLevel(u, state) > 0 &&
        getAliveModels(u).some((hm) =>
          aliveModels.some((am) => Math.max(0, edgeDist(hm, am)) <= 18.05),
        ),
    );
    const friendlyBoostCasters = nearbyHelperCasters.filter((u) => u.owner === unit.owner);
    const enemyCounterCasters = nearbyHelperCasters.filter((u) => u.owner !== unit.owner);

    const isHold = ctx.action === 'hold';
    const increasedRange = unitHasRule(unit, 'Increased Shooting Range', state) ? 6 : 0;
    const allRangedWeapons = aliveModels.flatMap((m) =>
      getModelEffectiveWeapons(m)
        .filter((w) => w.range > 0)
        .map((w) => ({ model: m, weapon: w })),
    );

    const renderSpellBox = () => {
      if (casterLevel <= 0 || unit.spellTokens <= 0) return null;
      return (
        <div className="bg-slate-950/70 border border-sky-500/30 rounded-lg p-2 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-sky-300 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> Pouvoirs Psychiques ({unit.spellTokens} jetons)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {spells.map((sp) => {
              const used = unit.spellsCastThisActivation.includes(sp.id);
              const affordable = unit.spellTokens >= sp.cost && !used;
              const active = selectedSpellId === sp.id;
              return (
                <button
                  key={sp.id}
                  type="button"
                  disabled={!affordable}
                  title={sp.description}
                  onClick={() => {
                    setSelectedSpellId(active ? '' : sp.id);
                    setSpellTargets([]);
                    setBoostCasterIds([]);
                    setCounterCasterIds([]);
                  }}
                  className={`px-2 py-1 rounded text-[11px] font-medium border transition ${
                    active
                      ? 'bg-sky-500/30 border-sky-400 text-sky-100'
                      : affordable
                        ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-sky-500/50'
                        : 'opacity-40 bg-slate-900 border-slate-800 text-slate-500'
                  }`}
                >
                  {sp.name} ({sp.cost})
                </button>
              );
            })}
          </div>

          {selectedSpellId &&
            (() => {
              const sp = spells.find((s) => s.id === selectedSpellId);
              if (!sp) return null;
              const validT = state.units.filter((t) => canCasterTargetUnit(unit, t, sp, state).valid);
              return (
                <div className="pt-1.5 border-t border-slate-800 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex flex-wrap gap-1 items-center">
                      <span className="text-[11px] text-slate-400">{sp.description}</span>
                      {validT.length === 0 ? (
                        <span className="text-[11px] text-rose-400">Aucune cible à portée/LoS.</span>
                      ) : (
                        validT.map((vt: UnitState) => {
                          const picked = spellTargets.includes(vt.id);
                          return (
                            <button
                              key={vt.id}
                              type="button"
                              onClick={() => {
                                setSpellTargets((prev) =>
                                  picked
                                    ? prev.filter((id) => id !== vt.id)
                                    : [...prev, vt.id].slice(0, sp.maxTargets),
                                );
                              }}
                              className={`px-2 py-0.5 rounded text-[11px] border ${
                                picked
                                  ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
                                  : 'bg-slate-800 text-slate-300 border-slate-700'
                              }`}
                            >
                              {vt.name}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={spellTargets.length === 0}
                      onClick={() => {
                        onDispatch({
                          type: 'CAST_SPELL',
                          spellId: sp.id,
                          targetIds: spellTargets,
                          boostCasterIds,
                          counterCasterIds,
                        });
                        setSelectedSpellId('');
                        setSpellTargets([]);
                        setBoostCasterIds([]);
                        setCounterCasterIds([]);
                      }}
                      className="px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold text-[11px]"
                    >
                      Incanter (4+)
                    </button>
                  </div>

                  {(friendlyBoostCasters.length > 0 || enemyCounterCasters.length > 0) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-300">
                      <span className="text-slate-400">Modificateurs 18&quot; :</span>
                      {friendlyBoostCasters.map((fc) => {
                        const checked = boostCasterIds.includes(fc.id);
                        return (
                          <label key={fc.id} className="inline-flex items-center gap-1 cursor-pointer text-emerald-300">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setBoostCasterIds((prev) =>
                                  checked ? prev.filter((id) => id !== fc.id) : [...prev, fc.id],
                                )
                              }
                            />
                            <span>+1 ({fc.name}, {fc.spellTokens}j)</span>
                          </label>
                        );
                      })}
                      {enemyCounterCasters.map((ec) => {
                        const checked = counterCasterIds.includes(ec.id);
                        return (
                          <label key={ec.id} className="inline-flex items-center gap-1 cursor-pointer text-rose-300">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setCounterCasterIds((prev) =>
                                  checked ? prev.filter((id) => id !== ec.id) : [...prev, ec.id],
                                )
                              }
                            />
                            <span>-1 Contre ({ec.name}, {ec.spellTokens}j)</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
        </div>
      );
    };

    const reachableEnemies = enemies
      .map((e) => ({
        enemy: e,
        report: calculateExpectedDamage(unit, e, 'shooting', state, false, isHold),
      }))
      .filter((x) => x.report.inRange && x.report.hasLoS);

    const handleFireAllAtTarget = (targetId: string) => {
      const target = state.units.find((u) => u.id === targetId);
      if (!target) return;
      const wIds = allRangedWeapons
        .filter(({ model, weapon }) => {
          const effR = weapon.range + increasedRange;
          const ind = hasRule(weapon.rules, 'Indirect') && isHold;
          return getAliveModels(target).some(
            (tm) =>
              Math.max(0, edgeDist(model, tm)) <= effR + 0.05 &&
              hasModelLineOfSight(model, unit.id, unit.owner, tm, target.id, state.units, state.terrain, ind),
          );
        })
        .map(({ weapon }) => weapon.id);
      if (wIds.length > 0) {
        onDispatch({ type: 'FIRE_WEAPONS', assignments: [{ targetUnitId: targetId, weaponIds: wIds }] });
      }
    };

    const handleFireSplitWeapons = () => {
      const byTarget = new Map<string, string[]>();
      for (const { weapon } of allRangedWeapons) {
        const tid = weaponTargetMap[weapon.id];
        if (!tid) continue;
        const arr = byTarget.get(tid) ?? [];
        arr.push(weapon.id);
        byTarget.set(tid, arr);
      }
      const assignments: ShootingAssignment[] = Array.from(byTarget.entries())
        .slice(0, 2)
        .map(([targetUnitId, weaponIds]) => ({ targetUnitId, weaponIds }));
      if (assignments.length > 0) {
        onDispatch({ type: 'FIRE_WEAPONS', assignments });
        setSplitWeaponsMode(false);
        setWeaponTargetMap({});
      }
    };

    return (
      <div className="bg-slate-900/95 border-t border-slate-800 px-4 py-2.5 space-y-2 max-h-64 overflow-y-auto">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-amber-300">
              Activation : {unit.name}
            </span>
            {hasVersatileExpert && unit.versatileExpertChoice === 'none' && (
              <div className="flex items-center gap-1 ml-2 bg-slate-950 px-2 py-0.5 rounded border border-purple-500/40">
                <span className="text-[11px] text-purple-300 font-medium">Versatile Expert :</span>
                <button
                  type="button"
                  onClick={() => onDispatch({ type: 'CHOOSE_VERSATILE_EXPERT', choice: 'ap' })}
                  className="px-1.5 py-0.5 rounded bg-purple-600/30 hover:bg-purple-600/50 text-[11px] text-purple-100"
                >
                  AP(+1)
                </button>
                <button
                  type="button"
                  onClick={() => onDispatch({ type: 'CHOOSE_VERSATILE_EXPERT', choice: 'hit' })}
                  className="px-1.5 py-0.5 rounded bg-purple-600/30 hover:bg-purple-600/50 text-[11px] text-purple-100"
                >
                  +1 Toucher
                </button>
              </div>
            )}
            {unit.versatileExpertChoice !== 'none' && (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300">
                VE: {unit.versatileExpertChoice === 'ap' ? 'AP(+1)' : '+1 Hit'}
              </span>
            )}
          </div>

          {ctx.subStep === 'shoot_or_cast' && (
            <button
              type="button"
              onClick={() => onDispatch({ type: 'END_ACTIVATION' })}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-200 flex items-center gap-1"
            >
              <SkipForward className="w-3.5 h-3.5" /> Terminer l'activation
            </button>
          )}
        </div>

        {/* Bounding optional prompt */}
        {hasBounding && ctx.subStep === 'choose_action' && (
          <div className="flex items-center justify-between bg-lime-500/10 border border-lime-500/30 rounded-lg px-3 py-1.5 text-xs">
            <span className="text-lime-300">
              Bounding actif : cliquez sur le plateau pour déplacer jusqu’à {ctx.boundingMaxDist}&quot; avant votre action, ou passez.
            </span>
            <button
              type="button"
              onClick={() => onDispatch({ type: 'SKIP_BOUNDING' })}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px]"
            >
              Passer Bounding
            </button>
          </div>
        )}

        {/* Step 1: Choose Action */}
        {ctx.subStep === 'choose_action' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onDispatch({ type: 'CHOOSE_UNIT_ACTION', action: 'hold' })}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-200 text-xs font-semibold flex items-center gap-1.5"
            >
              <Crosshair className="w-3.5 h-3.5" /> Hold (0&quot;, Tir + Indirect)
            </button>

            {!isImmobile && (
              <>
                <button
                  type="button"
                  onClick={() => onDispatch({ type: 'CHOOSE_UNIT_ACTION', action: 'advance' })}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-200 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Footprints className="w-3.5 h-3.5" /> Advance ({advanceMax}&quot; + Tir)
                </button>
                <button
                  type="button"
                  onClick={() => onDispatch({ type: 'CHOOSE_UNIT_ACTION', action: 'rush' })}
                  className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/50 text-sky-200 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Zap className="w-3.5 h-3.5" /> Rush ({rushMax}&quot;, sans tir)
                </button>
              </>
            )}

            {chargeableEnemies.map(({ enemy, info }) => {
              const rep = calculateExpectedDamage(unit, enemy, 'melee', state, true, false);
              return (
                <button
                  key={enemy.id}
                  type="button"
                  onClick={() =>
                    onDispatch({
                      type: 'CHOOSE_UNIT_ACTION',
                      action: 'charge',
                      chargeTargetId: enemy.id,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/60 text-rose-200 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Swords className="w-3.5 h-3.5" /> Charge {enemy.name} ({info.minDistance.toFixed(1)}&quot; • ~{rep.expectedWounds} PV)
                </button>
              );
            })}
            </div>
            {renderSpellBox()}
          </div>
        )}

        {/* Step 2: Move */}
        {ctx.subStep === 'move' && (
          <div className="flex items-center justify-between bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 text-xs">
            <span className="text-amber-200">
              Cliquez sur le plateau dans la zone {ctx.action === 'rush' ? 'Rush' : 'Advance'} pour prévisualiser le mouvement, ajustez chaque figurine si besoin, puis validez.
            </span>
            <button
              type="button"
              onClick={() =>
                onDispatch({
                  type: 'COMMIT_MOVE',
                  positions: getAliveModels(unit).map((m) => ({ x: m.x, y: m.y })),
                })
              }
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium shrink-0 ml-2"
            >
              Rester sur place (0&quot;)
            </button>
          </div>
        )}

        {/* Step 3: Abilities, Spells & Shooting */}
        {ctx.subStep === 'shoot_or_cast' && (
          <div className="space-y-2">
            {/* Special pre-attack unit abilities */}
            <div className="flex flex-wrap gap-1.5">
              {unitHasRule(unit, 'Mend', state) && !ctx.mendUsed && (
                <>
                  {state.units
                    .filter(
                      (a) =>
                        a.owner === unit.owner &&
                        a.deployed &&
                        getAliveModels(a).some(
                          (am) =>
                            am.tough > 1 &&
                            am.wounds > 0 &&
                            aliveModels.some((um) => Math.max(0, edgeDist(um, am)) <= 3.05),
                        ),
                    )
                    .map((ally) => (
                      <button
                        key={ally.id}
                        type="button"
                        onClick={() => onDispatch({ type: 'USE_MEND', targetUnitId: ally.id })}
                        className="px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-1"
                      >
                        <HeartPulse className="w-3.5 h-3.5" /> Mend : Soigner {ally.name} (D3)
                      </button>
                    ))}
                </>
              )}

              {unitHasRule(unit, 'Stealth Buff', state) && !ctx.stealthBuffUsed && (
                <button
                  type="button"
                  onClick={() => {
                    const allies = state.units
                      .filter(
                        (a) =>
                          a.owner === unit.owner &&
                          a.deployed &&
                          getAliveModels(a).some((am) =>
                            aliveModels.some((um) => Math.max(0, edgeDist(um, am)) <= 12.05),
                          ),
                      )
                      .slice(0, 3)
                      .map((a) => a.id);
                    if (allies.length > 0) {
                      onDispatch({ type: 'USE_STEALTH_BUFF', targetUnitIds: allies });
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 text-xs"
                >
                  Stealth Buff (alliés à 12&quot;)
                </button>
              )}

              {unitHasRule(unit, 'Precision Debuff', state) && !ctx.precisionDebuffUsed && (
                <button
                  type="button"
                  onClick={() => {
                    const targets = enemies
                      .filter((e) =>
                        getAliveModels(e).some((em) =>
                          aliveModels.some((um) => Math.max(0, edgeDist(um, em)) <= 18.05),
                        ),
                      )
                      .slice(0, 3)
                      .map((e) => e.id);
                    if (targets.length > 0) {
                      onDispatch({ type: 'USE_PRECISION_DEBUFF', targetUnitIds: targets });
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs"
                >
                  Precision Debuff (-1 touche ennemis à 18&quot;)
                </button>
              )}

              {unitHasRule(unit, 'Piercing Target', state) &&
                !ctx.piercingTargetUsed &&
                !unit.limitedAbilitiesUsed.includes('piercing_target') && (
                  <button
                    type="button"
                    onClick={() => {
                      const cnt = getUnitRuleValue(unit, 'Piercing Target', state) ?? 1;
                      const targets = enemies
                        .filter((e) =>
                          getAliveModels(e).some((em) =>
                            aliveModels.some((um) => Math.max(0, edgeDist(um, em)) <= 18.05),
                          ),
                        )
                        .slice(0, cnt)
                        .map((e) => e.id);
                      if (targets.length > 0) {
                        onDispatch({ type: 'USE_PIERCING_TARGET', targetUnitIds: targets });
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs"
                  >
                    Piercing Target (AP+1)
                  </button>
                )}
            </div>

            {/* Caster Spells */}
            {renderSpellBox()}

            {/* Shooting Panel */}
            {!ctx.shotUsed && ctx.action !== 'rush' && allRangedWeapons.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300 flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    Cibles de Tir à portée &amp; LoS :
                  </span>
                  {reachableEnemies.length > 1 && allRangedWeapons.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSplitWeaponsMode((v) => !v)}
                      className="text-[11px] text-amber-400 hover:underline"
                    >
                      {splitWeaponsMode ? 'Mode tir groupé' : 'Répartir par type d’arme (max 2 cibles)'}
                    </button>
                  )}
                </div>

                {reachableEnemies.length === 0 ? (
                  <div className="text-xs text-slate-500 italic">
                    Aucune unité ennemie à portée et ligne de vue.
                  </div>
                ) : !splitWeaponsMode ? (
                  <div className="flex flex-wrap gap-1.5">
                    {reachableEnemies.map(({ enemy, report }) => (
                      <button
                        key={enemy.id}
                        type="button"
                        onClick={() => handleFireAllAtTarget(enemy.id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/50 text-rose-100 text-xs font-semibold flex items-center gap-1.5 transition"
                      >
                        <Crosshair className="w-3.5 h-3.5 text-rose-400" />
                        <span>
                          Tirer sur {enemy.name} ({report.hitTarget}+ / Déf {report.defTarget}+
                          {report.coverActive ? ' Couvert' : ''} • ~{report.expectedWounds} PV)
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1.5">
                    {allRangedWeapons.map(({ weapon }) => (
                      <div key={weapon.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-200 truncate">
                          {weapon.name} ({weapon.range}&quot;, A{weapon.attacks})
                        </span>
                        <select
                          value={weaponTargetMap[weapon.id] ?? ''}
                          onChange={(e) =>
                            setWeaponTargetMap((prev) => ({ ...prev, [weapon.id]: e.target.value }))
                          }
                          className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-xs text-slate-200"
                        >
                          <option value="">-- Ne pas tirer --</option>
                          {reachableEnemies.map(({ enemy }) => (
                            <option key={enemy.id} value={enemy.id}>
                              {enemy.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleFireSplitWeapons}
                        className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                      >
                        Résoudre les tirs
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return null;
};
