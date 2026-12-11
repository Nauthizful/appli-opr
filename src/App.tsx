import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActionPanel } from './components/ActionPanel';
import { ArmySetupModal } from './components/ArmySetupModal';
import { BattlefieldCanvas } from './components/BattlefieldCanvas';
import { CombatLog } from './components/CombatLog';
import { RulesModal } from './components/RulesModal';
import { TopBar } from './components/TopBar';
import { UnitInspector } from './components/UnitInspector';
import { decideNextAiAction } from './engine/ai';
import {
  edgeDist,
  hasModelLineOfSight,
} from './engine/geometry';
import { parseArmyInput } from './engine/parser';
import { ARMY_PRESETS, MAP_PRESETS } from './engine/presets';
import { getAliveModels, getModelEffectiveWeapons, hasRule, unitHasRule } from './engine/ruleHelpers';
import { createInitialGameState, dispatchAction } from './engine/rules';
import type { GameAction, GameConfig, GameState, Vec2 } from './engine/types';
import {
  loadGameState,
  loadPrefs,
  saveGameState,
  savePrefs,
  type UserPrefs,
} from './utils/storage';

function buildDefaultConfig(): GameConfig {
  const p1Raw = ARMY_PRESETS.find((p) => p.id === 'plague_default_400')!;
  const p2Raw = ARMY_PRESETS.find((p) => p.id === 'alien_default_400')!;
  const p1Parsed = parseArmyInput(p1Raw.rawText, 'plague_disciples');
  const p2Parsed = parseArmyInput(p2Raw.rawText, 'alien_hives');
  return {
    mode: 'ai',
    p1Name: 'Plague Disciples',
    p2Name: 'Alien Hives (IA)',
    p1Units: p1Parsed.units,
    p2Units: p2Parsed.units,
    terrain: MAP_PRESETS[0].terrain,
    seed: Date.now() >>> 0,
    autoPlaceObjectives: true,
  };
}

export const App: React.FC = () => {
  const [gameState, setGameState] = useState<GameState>(() => {
    const saved = loadGameState();
    return saved ?? createInitialGameState(buildDefaultConfig());
  });
  const [history, setHistory] = useState<GameState[]>([]);
  const [lastConfig, setLastConfig] = useState<GameConfig>(() => buildDefaultConfig());

  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [hoveredUnitId, setHoveredUnitId] = useState<string | null>(null);
  const [pendingDeployUnitId, setPendingDeployUnitId] = useState<string | null>(null);
  const [draftPositions, setDraftPositions] = useState<Vec2[] | null>(null);

  const [rulerMode, setRulerMode] = useState(false);
  const [setupOpen, setSetupOpen] = useState(() => !loadGameState());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [prefs, setPrefs] = useState<UserPrefs>(() => loadPrefs());

  const stateRef = useRef(gameState);
  stateRef.current = gameState;

  // Persist game state on updates
  useEffect(() => {
    saveGameState(gameState);
  }, [gameState]);

  // Persist prefs
  useEffect(() => {
    savePrefs(prefs);
  }, [prefs]);

  // Sync default pendingDeployUnitId during setup phases
  useEffect(() => {
    if (
      gameState.phase === 'DEPLOYMENT' ||
      gameState.phase === 'SCOUT_DEPLOYMENT' ||
      gameState.phase === 'AMBUSH_DEPLOYMENT'
    ) {
      const isScout = gameState.phase === 'SCOUT_DEPLOYMENT';
      const isAmbush = gameState.phase === 'AMBUSH_DEPLOYMENT';
      const candidates = gameState.units.filter((u) => {
        if (u.owner !== gameState.activePlayer || u.deployed || getAliveModels(u).length === 0) return false;
        if (isScout) return u.reserveType === 'scout';
        if (isAmbush) return u.reserveType === 'ambush' && u.ambushDeferredRound !== gameState.round;
        return u.reserveType === 'none';
      });
      if (!candidates.some((c) => c.id === pendingDeployUnitId)) {
        setPendingDeployUnitId(candidates[0]?.id ?? null);
      }
    } else if (pendingDeployUnitId !== null) {
      setPendingDeployUnitId(null);
    }
  }, [gameState.phase, gameState.activePlayer, gameState.round, gameState.units, pendingDeployUnitId]);

  const applyAction = useCallback((action: GameAction, recordUndo = true) => {
    setGameState((prev) => {
      const next = dispatchAction(prev, action);
      if (next !== prev) {
        if (recordUndo) {
          setHistory((h) => [...h.slice(-39), prev]);
        }
        setDraftPositions(null);
      }
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const last = h[h.length - 1];
      setGameState(last);
      setDraftPositions(null);
      return h.slice(0, -1);
    });
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        setRulerMode((v) => !v);
      } else if (e.key === 'Escape') {
        setRulerMode(false);
        setDraftPositions(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo]);

  // AI Turn Driver (StrictMode-safe cleanup)
  const isAiTurn =
    !setupOpen &&
    gameState.mode === 'ai' &&
    gameState.activePlayer === 'p2' &&
    gameState.phase !== 'GAME_OVER';

  useEffect(() => {
    if (!isAiTurn) return;
    const delay =
      prefs.aiSpeed === 'instant' ? 40 : prefs.aiSpeed === 'fast' ? 160 : 480;

    const timer = window.setTimeout(() => {
      const curr = stateRef.current;
      if (curr.mode !== 'ai' || curr.activePlayer !== 'p2' || curr.phase === 'GAME_OVER') return;
      const decision = decideNextAiAction(curr);
      if (!decision) return;

      let nextState = curr;
      if (decision.reasoning) {
        nextState = dispatchAction(nextState, {
          type: 'APPEND_AI_LOG',
          message: decision.reasoning,
          actorUnitId:
            'unitId' in decision.action ? decision.action.unitId : curr.activeUnit?.unitId,
        });
      }
      nextState = dispatchAction(nextState, decision.action);
      setGameState(nextState);
    }, delay);

    return () => window.clearTimeout(timer);
  }, [isAiTurn, gameState, prefs.aiSpeed]);

  const handleStartNewGame = (config: GameConfig) => {
    setLastConfig(config);
    const fresh = createInitialGameState(config);
    setGameState(fresh);
    setHistory([]);
    setSelectedUnitId(fresh.units[0]?.id ?? null);
    setDraftPositions(null);
    setSetupOpen(false);
  };

  const handleRestartSame = () => {
    handleStartNewGame({ ...lastConfig, seed: Date.now() >>> 0 });
  };

  const handleDeployOnBoard = (unitId: string, pos: Vec2[]) => {
    if (gameState.phase === 'DEPLOYMENT') {
      applyAction({ type: 'DEPLOY_UNIT', unitId, positions: pos });
    } else if (
      gameState.phase === 'SCOUT_DEPLOYMENT' ||
      gameState.phase === 'AMBUSH_DEPLOYMENT'
    ) {
      applyAction({ type: 'DEPLOY_RESERVE_UNIT', unitId, positions: pos });
    }
  };

  const handleConfirmMove = (pos: Vec2[]) => {
    if (gameState.phase === 'CONSOLIDATION') {
      applyAction({ type: 'COMMIT_CONSOLIDATION', positions: pos });
      return;
    }
    if (
      gameState.phase === 'UNIT_ACTION' &&
      gameState.activeUnit &&
      !gameState.activeUnit.boundingUsed &&
      gameState.activeUnit.boundingMaxDist &&
      gameState.activeUnit.subStep === 'choose_action'
    ) {
      applyAction({ type: 'USE_BOUNDING', positions: pos });
      return;
    }
    applyAction({ type: 'COMMIT_MOVE', positions: pos });
  };

  const handleShootTargetFromCanvas = (targetId: string) => {
    const ctx = gameState.activeUnit;
    if (!ctx) return;
    const unit = gameState.units.find((u) => u.id === ctx.unitId);
    const target = gameState.units.find((u) => u.id === targetId);
    if (!unit || !target) return;

    const isHold = ctx.action === 'hold';
    const incRange = unitHasRule(unit, 'Increased Shooting Range', gameState) ? 6 : 0;
    const wIds: string[] = [];
    for (const m of getAliveModels(unit)) {
      for (const w of getModelEffectiveWeapons(m)) {
        if (w.range <= 0) continue;
        const ind = hasRule(w.rules, 'Indirect') && isHold;
        const ok = getAliveModels(target).some(
          (tm) =>
            Math.max(0, edgeDist(m, tm)) <= w.range + incRange + 0.05 &&
            hasModelLineOfSight(m, unit.id, unit.owner, tm, target.id, gameState.units, gameState.terrain, ind),
        );
        if (ok) wIds.push(w.id);
      }
    }
    if (wIds.length > 0) {
      applyAction({ type: 'FIRE_WEAPONS', assignments: [{ targetUnitId: targetId, weaponIds: wIds }] });
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <TopBar
        state={gameState}
        canUndo={history.length > 0}
        prefs={prefs}
        onUndo={handleUndo}
        onToggleGrid={() => setPrefs((p) => ({ ...p, showGrid: !p.showGrid }))}
        onChangeAiSpeed={(aiSpeed) => setPrefs((p) => ({ ...p, aiSpeed }))}
        onOpenRules={() => setRulesOpen(true)}
        onOpenSetup={() => setSetupOpen(true)}
        onRestartSameLists={handleRestartSame}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <UnitInspector
          state={gameState}
          selectedUnitId={selectedUnitId}
          onSelectUnit={setSelectedUnitId}
        />

        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 min-h-0 relative">
            <BattlefieldCanvas
              state={gameState}
              selectedUnitId={selectedUnitId}
              hoveredUnitId={hoveredUnitId}
              pendingDeployUnitId={pendingDeployUnitId}
              rulerMode={rulerMode}
              showGrid={prefs.showGrid}
              isAiThinking={isAiTurn}
              draftPositions={draftPositions}
              onChangeDraftPositions={setDraftPositions}
              onSelectUnit={setSelectedUnitId}
              onHoverUnit={setHoveredUnitId}
              onPlaceObjective={(pt) => applyAction({ type: 'PLACE_OBJECTIVE', x: pt.x, y: pt.y })}
              onDeployUnit={handleDeployOnBoard}
              onConfirmMove={handleConfirmMove}
              onChargeTarget={(tid) =>
                applyAction({ type: 'CHOOSE_UNIT_ACTION', action: 'charge', chargeTargetId: tid })
              }
              onShootTarget={handleShootTargetFromCanvas}
              onResolvePushPos={(modelId, pt) =>
                applyAction({ type: 'RESOLVE_PUSH', pushModelId: modelId, newPos: pt })
              }
              onToggleRuler={() => setRulerMode((v) => !v)}
            />
          </div>

          <ActionPanel
            state={gameState}
            pendingDeployUnitId={pendingDeployUnitId}
            onSelectPendingDeployUnit={setPendingDeployUnitId}
            onDispatch={(act) => applyAction(act)}
            onOpenNewGame={() => setSetupOpen(true)}
            onSelectUnit={setSelectedUnitId}
          />
        </main>

        <CombatLog entries={gameState.log} />
      </div>

      <ArmySetupModal
        isOpen={setupOpen}
        canClose={true}
        onClose={() => setSetupOpen(false)}
        onStartGame={handleStartNewGame}
      />

      <RulesModal isOpen={rulesOpen} onClose={() => setRulesOpen(false)} />
    </div>
  );
};

export default App;
