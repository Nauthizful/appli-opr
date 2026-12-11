import {
  resolveDirectHits,
  resolveMoraleTest,
  resolveWeaponsAttack,
} from './combat';
import {
  BOARD_SIZE,
  canUnitChargeTarget,
  clampToBoard,
  computeChargeAndPileInPositions,
  computeMeleeSeparation,
  computeSquadFormation,
  dist,
  edgeDist,
  getUnitMaxMove,
  hasModelLineOfSight,
  validateUnitPlacement,
} from './geometry';
import { normalizeSeed, rollD3, rollD6, rollND6 } from './rng';
import {
  buildDefaultAuraGrants,
  getAliveModels,
  getModelEffectiveWeapons,
  getUnitCasterLevel,
  getUnitRuleValue,
  hasRule,
  isUnitHalfOrLess,
  unitHasMajorityRule,
  unitHasRule,
} from './ruleHelpers';
import { getSpellsForFaction, resolveSpellCast } from './spells';
import type {
  ArmyUnitTemplate,
  CombatLogCategory,
  CombatLogEntry,
  DiceRollRecord,
  GameAction,
  GameConfig,
  GameState,
  ModelState,
  ObjectiveState,
  PlayerId,
  UnitState,
  Vec2,
  VisualEvent,
  Weapon,
} from './types';

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function addLog(
  state: GameState,
  category: CombatLogCategory,
  message: string,
  opts?: { actorUnitId?: string; details?: string[]; dice?: DiceRollRecord[] },
): void {
  const entry: CombatLogEntry = {
    id: `log_${state.nextIdCounter++}`,
    round: state.round,
    category,
    actorUnitId: opts?.actorUnitId,
    message,
    details: opts?.details && opts.details.length > 0 ? opts.details : undefined,
    dice: opts?.dice && opts.dice.length > 0 ? opts.dice : undefined,
  };
  state.log.push(entry);
}

function emitEvent(state: GameState, ev: VisualEvent): void {
  state.lastEvents.push(ev);
}

function getBaseRadius(tough: number, size: number): number {
  if (tough >= 18) return 1.0;
  if (tough >= 9) return 0.75;
  if (size > 1) return 0.5;
  return 0.6;
}

function distributeWeaponsToModels(
  tpl: ArmyUnitTemplate,
  unitId: string,
): Weapon[][] {
  const perModel: Weapon[][] = Array.from({ length: tpl.size }, () => []);
  if (tpl.size === 1) {
    let wCounter = 0;
    for (const entry of tpl.weapons) {
      for (let c = 0; c < entry.count; c++) {
        perModel[0].push({
          ...structuredClone(entry.weapon),
          id: `${unitId}_m0_w${wCounter++}`,
        });
      }
    }
    return perModel;
  }

  let rangedIdx = 0;
  let meleeIdx = 0;
  let wCounter = 0;

  for (const entry of tpl.weapons) {
    const isRanged = entry.weapon.range > 0;
    if (entry.count >= tpl.size) {
      const per = Math.floor(entry.count / tpl.size);
      const rem = entry.count % tpl.size;
      for (let m = 0; m < tpl.size; m++) {
        const copies = per + (m < rem ? 1 : 0);
        for (let c = 0; c < copies; c++) {
          perModel[m].push({
            ...structuredClone(entry.weapon),
            id: `${unitId}_m${m}_w${wCounter++}`,
          });
        }
      }
    } else {
      for (let c = 0; c < entry.count; c++) {
        const mIdx = isRanged ? rangedIdx % tpl.size : meleeIdx % tpl.size;
        perModel[mIdx].push({
          ...structuredClone(entry.weapon),
          id: `${unitId}_m${mIdx}_w${wCounter++}`,
        });
        if (isRanged) rangedIdx++;
        else meleeIdx++;
      }
    }
  }

  return perModel;
}

function createUnitFromTemplate(
  tpl: ArmyUnitTemplate,
  owner: PlayerId,
  index: number,
): UnitState {
  const unitId = `${owner}_u${index}`;
  const radius = getBaseRadius(tpl.tough, tpl.size);
  const weaponsByModel = distributeWeaponsToModels(tpl, unitId);

  const models: ModelState[] = Array.from({ length: tpl.size }, (_, mIdx) => ({
    id: `${unitId}_m${mIdx}`,
    index: mIdx,
    x: -10,
    y: -10,
    baseRadius: radius,
    tough: tpl.tough,
    wounds: 0,
    alive: true,
    weapons: weaponsByModel[mIdx],
    rules: structuredClone(tpl.rules),
  }));

  return {
    id: unitId,
    templateId: tpl.id,
    owner,
    faction: tpl.faction,
    name: tpl.name,
    startingSize: tpl.size,
    quality: tpl.quality,
    defense: tpl.defense,
    cost: tpl.cost,
    rules: structuredClone(tpl.rules),
    models,
    activated: false,
    shaken: false,
    fatigued: false,
    movedThisRound: false,
    deployed: false,
    reserveType: 'none',
    deployedViaAmbushThisRound: false,
    spellTokens: 0,
    spellsCastThisActivation: [],
    versatileExpertChoice: 'none',
    unpredictableChoice: 'none',
    buffFlags: {},
    piercingGrowthTokens: 0,
    piercingTargetTokens: 0,
    hitAndRunUsedThisRound: false,
    limitedAbilitiesUsed: [],
  };
}

export function getDeploymentBounds(
  owner: PlayerId,
  baseRadius: number,
  isScoutDeploy = false,
): { minX: number; maxX: number; minY: number; maxY: number } {
  const minX = baseRadius;
  const maxX = BOARD_SIZE - baseRadius;
  if (owner === 'p1') {
    // P1 South edge: y in [36, 48] (Scout: within 9" -> y >= 27)
    return {
      minX,
      maxX,
      minY: (isScoutDeploy ? 27 : 36) + baseRadius,
      maxY: BOARD_SIZE - baseRadius,
    };
  }
  // P2 North edge: y in [0, 12] (Scout: within 9" -> y <= 21)
  return {
    minX,
    maxX,
    minY: baseRadius,
    maxY: (isScoutDeploy ? 21 : 12) - baseRadius,
  };
}

function generateFairObjectiveCoords(
  count: number,
  existing: ObjectiveState[],
  rngState: number,
): { created: ObjectiveState[]; nextRng: number } {
  let rng = rngState;
  const created: ObjectiveState[] = [];
  const allPoints = [...existing];

  // Candidate strategic coordinates well outside 12" deployment zones (y in [14, 34])
  const anchors: Vec2[] = [
    { x: 24, y: 24 },
    { x: 10, y: 20 },
    { x: 38, y: 28 },
    { x: 11, y: 31 },
    { x: 37, y: 17 },
  ];

  for (let i = existing.length; i < count; i++) {
    let chosen: Vec2 | null = null;
    for (let attempt = 0; attempt < 50; attempt++) {
      let pt: Vec2;
      if (attempt < anchors.length) {
        const [jx, r1] = rollD6(rng);
        const [jy, r2] = rollD6(r1);
        rng = r2;
        pt = {
          x: Math.max(4, Math.min(44, anchors[attempt].x + (jx - 3.5) * 0.8)),
          y: Math.max(14, Math.min(34, anchors[attempt].y + (jy - 3.5) * 0.8)),
        };
      } else {
        const [rx, r1] = rollND6(rng, 2);
        rng = r1;
        pt = {
          x: 5 + ((rx[0] - 1) / 5) * 38,
          y: 14 + ((rx[1] - 1) / 5) * 20,
        };
      }

      const farEnough = allPoints.every((o) => dist(o, pt) >= 9.2);
      if (farEnough) {
        chosen = { x: Number(pt.x.toFixed(1)), y: Number(pt.y.toFixed(1)) };
        break;
      }
    }
    if (!chosen) {
      chosen = { x: 8 + (i * 8) % 32, y: i % 2 === 0 ? 18 : 30 };
    }
    const obj: ObjectiveState = {
      id: `obj_${i + 1}`,
      label: `Objectif #${i + 1}`,
      x: chosen.x,
      y: chosen.y,
      radius: 0.5,
      owner: null,
    };
    created.push(obj);
    allPoints.push(obj);
  }

  return { created, nextRng: rng };
}

export function createInitialGameState(config: GameConfig): GameState {
  let rng = normalizeSeed(config.seed ?? Date.now());
  const p1Units = config.p1Units.map((tpl, i) => createUnitFromTemplate(tpl, 'p1', i));
  const p2Units = config.p2Units.map((tpl, i) => createUnitFromTemplate(tpl, 'p2', i));
  const units = [...p1Units, ...p2Units];
  const auraGrants = buildDefaultAuraGrants(units);

  const [d3Obj, rng1] = rollD3(rng);
  rng = rng1;
  const totalObjectivesToPlace = d3Obj + 2;

  // Deployment roll-off
  let p1Roll = 0;
  let p2Roll = 0;
  do {
    const [r1, next1] = rollD6(rng);
    const [r2, next2] = rollD6(next1);
    p1Roll = r1;
    p2Roll = r2;
    rng = next2;
  } while (p1Roll === p2Roll);

  const deploymentWinner: PlayerId = p1Roll > p2Roll ? 'p1' : 'p2';

  const state: GameState = {
    version: 1,
    mode: config.mode,
    round: 1,
    maxRounds: 4,
    phase: 'OBJECTIVE_PLACEMENT',
    activePlayer: deploymentWinner,
    deploymentWinner,
    firstPlayerThisRound: deploymentWinner,
    firstToFinishLastRound: null,
    p1FinishedRound: false,
    p2FinishedRound: false,
    p1Name: config.p1Name || 'Joueur 1',
    p2Name: config.p2Name || (config.mode === 'ai' ? 'IA Adversaire' : 'Joueur 2'),
    units,
    auraGrants,
    terrain: structuredClone(config.terrain),
    objectives: [],
    totalObjectivesToPlace,
    activeUnit: null,
    pendingMelee: null,
    pendingPush: null,
    pendingConsolidation: null,
    winner: null,
    winReason: null,
    rngState: rng,
    log: [],
    lastEvents: [],
    nextIdCounter: 1,
  };

  addLog(
    state,
    'setup',
    `Partie initialisée : ${totalObjectivesToPlace} objectifs (D3+2 = ${d3Obj}+2). Roll-off déploiement : ${state.p1Name} (${p1Roll}) vs ${state.p2Name} (${p2Roll}) — ${deploymentWinner === 'p1' ? state.p1Name : state.p2Name} commence !`,
  );

  if (config.autoPlaceObjectives) {
    const res = generateFairObjectiveCoords(totalObjectivesToPlace, [], state.rngState);
    state.objectives = res.created;
    state.rngState = res.nextRng;
    state.phase = 'DEPLOYMENT';
    state.activePlayer = deploymentWinner;
    addLog(state, 'objective', `${totalObjectivesToPlace} objectifs placés automatiquement sur la table.`);
  }

  return state;
}

function getPlayerUnits(state: GameState, player: PlayerId): UnitState[] {
  return state.units.filter((u) => u.owner === player);
}

function getUndeployedRegularUnits(state: GameState, player?: PlayerId): UnitState[] {
  return state.units.filter(
    (u) =>
      (!player || u.owner === player) &&
      !u.deployed &&
      u.reserveType === 'none' &&
      getAliveModels(u).length > 0,
  );
}

function getUndeployedScoutUnits(state: GameState, player?: PlayerId): UnitState[] {
  return state.units.filter(
    (u) =>
      (!player || u.owner === player) &&
      !u.deployed &&
      u.reserveType === 'scout' &&
      getAliveModels(u).length > 0,
  );
}

function getPendingAmbushUnitsThisRound(state: GameState, player?: PlayerId): UnitState[] {
  if (state.round < 2) return [];
  return state.units.filter(
    (u) =>
      (!player || u.owner === player) &&
      !u.deployed &&
      u.reserveType === 'ambush' &&
      u.ambushDeferredRound !== state.round &&
      getAliveModels(u).length > 0,
  );
}

function getUnactivatedUnits(state: GameState, player: PlayerId): UnitState[] {
  return state.units.filter(
    (u) => u.owner === player && u.deployed && !u.activated && getAliveModels(u).length > 0,
  );
}

function startNewRound(state: GameState): void {
  state.p1FinishedRound = false;
  state.p2FinishedRound = false;
  state.activeUnit = null;
  state.pendingMelee = null;
  state.pendingPush = null;
  state.pendingConsolidation = null;

  if (state.round === 1) {
    state.firstPlayerThisRound = state.deploymentWinner;
  } else {
    state.firstPlayerThisRound = state.firstToFinishLastRound ?? state.deploymentWinner;
  }
  state.activePlayer = state.firstPlayerThisRound;

  const details: string[] = [];
  for (const u of state.units) {
    const alive = getAliveModels(u);
    if (alive.length === 0) continue;

    u.activated = false;
    u.fatigued = false;
    u.movedThisRound = false;
    u.deployedViaAmbushThisRound = false;
    u.hitAndRunUsedThisRound = false;
    u.versatileExpertChoice = 'none';
    u.unpredictableChoice = 'none';

    if (u.deployed) {
      // Caster tokens
      const casterLvl = getUnitCasterLevel(u, state);
      if (casterLvl > 0) {
        const before = u.spellTokens;
        u.spellTokens = Math.min(6, u.spellTokens + casterLvl);
        if (u.spellTokens > before) {
          details.push(`${u.name} reçoit +${u.spellTokens - before} jeton(s) de sort (${u.spellTokens}/6).`);
        }
      }

      // Steadfast check
      if (u.shaken && unitHasMajorityRule(u, 'Steadfast', state)) {
        const [roll, nextRng] = rollD6(state.rngState);
        state.rngState = nextRng;
        if (roll >= 4) {
          u.shaken = false;
          details.push(`${u.name} (Steadfast : ${roll}) se remet de Shaken !`);
        } else {
          details.push(`${u.name} (Steadfast : ${roll}) reste Shaken.`);
        }
      }

      // Piercing Growth token
      if (!u.shaken && unitHasRule(u, 'Piercing Growth', state) && u.piercingGrowthTokens < 4) {
        u.piercingGrowthTokens += 1;
        details.push(`${u.name} gagne 1 jeton Piercing Growth (${u.piercingGrowthTokens}/4).`);
      }
    }
  }

  addLog(
    state,
    'system',
    `=== Début du Round ${state.round}/${state.maxRounds} === (${state.firstPlayerThisRound === 'p1' ? state.p1Name : state.p2Name} active en premier)`,
    { details },
  );

  // Check Ambush deployment at start of rounds 2+
  if (state.round >= 2 && getPendingAmbushUnitsThisRound(state).length > 0) {
    state.phase = 'AMBUSH_DEPLOYMENT';
    const firstHasAmbush = getPendingAmbushUnitsThisRound(state, state.firstPlayerThisRound).length > 0;
    state.activePlayer = firstHasAmbush
      ? state.firstPlayerThisRound
      : state.firstPlayerThisRound === 'p1'
        ? 'p2'
        : 'p1';
    addLog(state, 'setup', "Phase de déploiement Ambush : déployez vos réserves à >9\" des ennemis.");
  } else {
    state.phase = 'ACTIVATION_SELECT';
    ensureActivePlayerHasUnit(state);
  }
}

function advanceDeploymentPhaseIfReady(state: GameState): void {
  const p1Reg = getUndeployedRegularUnits(state, 'p1');
  const p2Reg = getUndeployedRegularUnits(state, 'p2');
  if (p1Reg.length === 0 && p2Reg.length === 0) {
    const scouts = getUndeployedScoutUnits(state);
    if (scouts.length > 0) {
      state.phase = 'SCOUT_DEPLOYMENT';
      const firstHas = getUndeployedScoutUnits(state, state.deploymentWinner).length > 0;
      state.activePlayer = firstHas
        ? state.deploymentWinner
        : state.deploymentWinner === 'p1'
          ? 'p2'
          : 'p1';
      addLog(
        state,
        'setup',
        'Déploiement principal terminé. Placez maintenant les unités Scout (jusqu’à 9" devant votre zone, à >9" des ennemis non-Scout).',
      );
    } else {
      startNewRound(state);
    }
    return;
  }

  const other: PlayerId = state.activePlayer === 'p1' ? 'p2' : 'p1';
  if (getUndeployedRegularUnits(state, other).length > 0) {
    state.activePlayer = other;
  }
}

function advanceScoutPhaseIfReady(state: GameState): void {
  const remaining = getUndeployedScoutUnits(state);
  if (remaining.length === 0) {
    startNewRound(state);
    return;
  }
  const other: PlayerId = state.activePlayer === 'p1' ? 'p2' : 'p1';
  if (getUndeployedScoutUnits(state, other).length > 0) {
    state.activePlayer = other;
  }
}

function advanceAmbushPhaseIfReady(state: GameState): void {
  const remaining = getPendingAmbushUnitsThisRound(state);
  if (remaining.length === 0) {
    state.phase = 'ACTIVATION_SELECT';
    state.activePlayer = state.firstPlayerThisRound;
    ensureActivePlayerHasUnit(state);
    return;
  }
  const other: PlayerId = state.activePlayer === 'p1' ? 'p2' : 'p1';
  if (getPendingAmbushUnitsThisRound(state, other).length > 0) {
    state.activePlayer = other;
  }
}

function checkTotalWipeout(state: GameState): boolean {
  const p1Alive = getPlayerUnits(state, 'p1').some((u) => getAliveModels(u).length > 0);
  const p2Alive = getPlayerUnits(state, 'p2').some((u) => getAliveModels(u).length > 0);

  if (!p1Alive && !p2Alive) {
    state.phase = 'GAME_OVER';
    state.winner = 'draw';
    state.winReason = 'Annihilation mutuelle des deux armées.';
    addLog(state, 'system', state.winReason);
    return true;
  }
  if (!p1Alive) {
    state.phase = 'GAME_OVER';
    state.winner = 'p2';
    state.winReason = `Victoire totale de ${state.p2Name} : armée adverse détruite !`;
    addLog(state, 'system', state.winReason);
    return true;
  }
  if (!p2Alive) {
    state.phase = 'GAME_OVER';
    state.winner = 'p1';
    state.winReason = `Victoire totale de ${state.p1Name} : armée adverse détruite !`;
    addLog(state, 'system', state.winReason);
    return true;
  }
  return false;
}

function evaluateEndOfRoundObjectives(state: GameState): void {
  const details: string[] = [];

  for (const obj of state.objectives) {
    const canHold = (player: PlayerId): boolean =>
      state.units.some((u) => {
        if (
          u.owner !== player ||
          !u.deployed ||
          u.shaken ||
          u.deployedViaAmbushThisRound
        ) {
          return false;
        }
        return getAliveModels(u).some(
          (m) => dist(m, obj) - m.baseRadius - obj.radius <= 3.05,
        );
      });

    const p1Holds = canHold('p1');
    const p2Holds = canHold('p2');
    const prev = obj.owner;

    if (p1Holds && p2Holds) {
      obj.owner = null;
      details.push(`${obj.label} contesté -> redevient Neutre.`);
    } else if (p1Holds) {
      obj.owner = 'p1';
      details.push(`${obj.label} ${prev === 'p1' ? 'conservé' : 'capturé'} par ${state.p1Name}.`);
    } else if (p2Holds) {
      obj.owner = 'p2';
      details.push(`${obj.label} ${prev === 'p2' ? 'conservé' : 'capturé'} par ${state.p2Name}.`);
    } else if (prev) {
      details.push(`${obj.label} reste sous contrôle de ${prev === 'p1' ? state.p1Name : state.p2Name}.`);
    }
  }

  const p1Score = state.objectives.filter((o) => o.owner === 'p1').length;
  const p2Score = state.objectives.filter((o) => o.owner === 'p2').length;
  addLog(
    state,
    'objective',
    `Fin du Round ${state.round} — Objectifs : ${state.p1Name} ${p1Score} | ${state.p2Name} ${p2Score}`,
    { details },
  );
}

function ensureActivePlayerHasUnit(state: GameState): void {
  if (checkTotalWipeout(state)) return;

  const p1Left = getUnactivatedUnits(state, 'p1');
  const p2Left = getUnactivatedUnits(state, 'p2');

  if (p1Left.length === 0 && !state.p1FinishedRound) {
    state.p1FinishedRound = true;
    if (!state.firstToFinishLastRound && p2Left.length > 0) {
      state.firstToFinishLastRound = 'p1';
    }
  }
  if (p2Left.length === 0 && !state.p2FinishedRound) {
    state.p2FinishedRound = true;
    if (!state.firstToFinishLastRound && p1Left.length > 0) {
      state.firstToFinishLastRound = 'p2';
    }
  }

  if (p1Left.length === 0 && p2Left.length === 0) {
    evaluateEndOfRoundObjectives(state);
    if (state.round >= state.maxRounds) {
      const p1Score = state.objectives.filter((o) => o.owner === 'p1').length;
      const p2Score = state.objectives.filter((o) => o.owner === 'p2').length;
      state.phase = 'GAME_OVER';
      if (p1Score > p2Score) {
        state.winner = 'p1';
        state.winReason = `${state.p1Name} remporte la partie aux objectifs (${p1Score} à ${p2Score}) !`;
      } else if (p2Score > p1Score) {
        state.winner = 'p2';
        state.winReason = `${state.p2Name} remporte la partie aux objectifs (${p2Score} à ${p1Score}) !`;
      } else {
        state.winner = 'draw';
        state.winReason = `Égalité parfaite après 4 rounds (${p1Score} à ${p2Score}) !`;
      }
      addLog(state, 'system', state.winReason);
      return;
    }

    state.round += 1;
    state.firstToFinishLastRound = state.firstToFinishLastRound ?? state.firstPlayerThisRound;
    startNewRound(state);
    return;
  }

  const currLeft = state.activePlayer === 'p1' ? p1Left : p2Left;
  if (currLeft.length === 0) {
    state.activePlayer = state.activePlayer === 'p1' ? 'p2' : 'p1';
  }
}

function finishUnitActivation(state: GameState): void {
  const ctx = state.activeUnit;
  if (ctx) {
    const unit = state.units.find((u) => u.id === ctx.unitId);
    if (unit) {
      // Resolve shooting Morale checks on any units hit this activation
      for (const [targetId, tracker] of Object.entries(ctx.shootingWoundsTracker)) {
        const enemy = state.units.find((u) => u.id === targetId);
        const aliveE = enemy ? getAliveModels(enemy) : [];
        if (!enemy || aliveE.length === 0) continue;
        const scourgeHalfOrLess =
          tracker.scourge > 0 &&
          (enemy.startingSize === 1
            ? aliveE[0].tough - aliveE[0].wounds - tracker.scourge <= aliveE[0].tough / 2
            : aliveE.reduce((s, m) => s + Math.max(0, m.tough - m.wounds), 0) - tracker.scourge <=
              (enemy.startingSize * (enemy.models[0]?.tough ?? 1)) / 2);
        if ((isUnitHalfOrLess(enemy) || scourgeHalfOrLess) && (tracker.wounds > 0 || tracker.scourge > 0)) {
          const mRes = resolveMoraleTest(enemy, state, false);
          addLog(state, 'morale', `Test de Moral (Tir) pour ${enemy.name}`, {
            actorUnitId: enemy.id,
            details: mRes.details,
            dice: mRes.diceRecords,
          });
          if (mRes.shaken && !state.pendingPush) {
            const [pRoll, nextRng] = rollD6(state.rngState);
            state.rngState = nextRng;
            if (pRoll >= 4) {
              state.pendingPush = {
                attackerUnitId: unit.id,
                targetUnitId: enemy.id,
                roll: pRoll,
              };
              addLog(
                state,
                'movement',
                `Pushing (${pRoll} sur 4+) : ${unit.name} peut repousser ${enemy.name} jusqu'à 2" !`,
                { actorUnitId: unit.id },
              );
            }
          }
        }
      }

      unit.activated = true;
      unit.versatileExpertChoice = 'none';
      unit.unpredictableChoice = 'none';
    }
  }

  state.activeUnit = null;

  if (state.pendingPush) {
    state.phase = 'PUSH_PROMPT';
    return;
  }

  const p1Left = getUnactivatedUnits(state, 'p1');
  const p2Left = getUnactivatedUnits(state, 'p2');
  if (p1Left.length === 0 && !state.p1FinishedRound) {
    state.p1FinishedRound = true;
    state.firstToFinishLastRound = state.firstToFinishLastRound ?? 'p1';
  }
  if (p2Left.length === 0 && !state.p2FinishedRound) {
    state.p2FinishedRound = true;
    state.firstToFinishLastRound = state.firstToFinishLastRound ?? 'p2';
  }

  const other: PlayerId = state.activePlayer === 'p1' ? 'p2' : 'p1';
  state.activePlayer = other;
  state.phase = 'ACTIVATION_SELECT';
  ensureActivePlayerHasUnit(state);
}

function finalizeMeleeCombat(state: GameState): void {
  const pm = state.pendingMelee;
  if (!pm) return;
  const charger = state.units.find((u) => u.id === pm.chargerId);
  const defender = state.units.find((u) => u.id === pm.defenderId);
  if (!charger || !defender) {
    state.pendingMelee = null;
    finishUnitActivation(state);
    return;
  }

  const details: string[] = [];
  const diceRecords: DiceRollRecord[] = [];

  // Self-Destruct(X) check
  const triggerSelfDestruct = (bombUnit: UnitState, enemyUnit: UnitState) => {
    const sdVal = getUnitRuleValue(bombUnit, 'Self-Destruct', state);
    if (!sdVal || bombUnit.limitedAbilitiesUsed.includes('self_destruct')) return;
    bombUnit.limitedAbilitiesUsed.push('self_destruct');
    if (getAliveModels(enemyUnit).length > 0) {
      const sdRes = resolveDirectHits(bombUnit, enemyUnit, sdVal, [], state, state.rngState, false);
      state.rngState = sdRes.nextRngState;
      details.push(`${bombUnit.name} déclenche Self-Destruct(${sdVal}) sur ${enemyUnit.name} (${sdRes.woundsDealt} blessure(s)) !`);
      diceRecords.push(...sdRes.diceRecords);
    }
    // Remove surviving Self-Destruct models
    for (const m of bombUnit.models) {
      m.alive = false;
      m.wounds = m.tough;
    }
  };

  if (unitHasRule(defender, 'Self-Destruct', state)) {
    triggerSelfDestruct(defender, charger);
  }
  if (unitHasRule(charger, 'Self-Destruct', state)) {
    triggerSelfDestruct(charger, defender);
  }

  const chargerAlive = getAliveModels(charger).length > 0;
  const defenderAlive = getAliveModels(defender).length > 0;

  // Compare Melee Results if both survived (or loser test if one still alive? Core Rules:
  // "Once both units are done, the losing unit must take a Morale Test... If either unit is destroyed, the other may move by up to 3\", else chargers must move back and separate by 1\".")
  if (chargerAlive && defenderAlive) {
    const chargerFear = getAliveModels(charger).some((m) => hasRule(m.rules, 'Fear'))
      ? (getUnitRuleValue(charger, 'Fear', state) ?? 0)
      : 0;
    const defenderFear = getAliveModels(defender).some((m) => hasRule(m.rules, 'Fear'))
      ? (getUnitRuleValue(defender, 'Fear', state) ?? 0)
      : 0;

    // Charger's effective losses vs Defender's effective losses
    const chargerTook = pm.defenderWoundsDealt + pm.defenderScourgeBonus + defenderFear;
    const defenderTook = pm.chargerWoundsDealt + pm.chargerScourgeBonus + chargerFear;

    details.push(
      `Résultat mêlée : ${charger.name} a subi ${chargerTook} (${pm.defenderWoundsDealt}${defenderFear ? ` + Fear(${defenderFear})` : ''}${pm.defenderScourgeBonus ? ` + Scourge(${pm.defenderScourgeBonus})` : ''}) | ${defender.name} a subi ${defenderTook} (${pm.chargerWoundsDealt}${chargerFear ? ` + Fear(${chargerFear})` : ''}${pm.chargerScourgeBonus ? ` + Scourge(${pm.chargerScourgeBonus})` : ''}).`,
    );

    if (chargerTook !== defenderTook) {
      const loser = chargerTook > defenderTook ? charger : defender;
      const mRes = resolveMoraleTest(loser, state, true);
      details.push(...mRes.details);
      diceRecords.push(...mRes.diceRecords);
    } else {
      details.push('Égalité en mêlée : aucun test de Moral.');
    }
  }

  addLog(state, 'combat', `Fin de la mêlée : ${charger.name} vs ${defender.name}`, {
    actorUnitId: charger.id,
    details,
    dice: diceRecords,
  });

  // Check again who survived after Morale / Rout
  const cAliveNow = getAliveModels(charger).length > 0;
  const dAliveNow = getAliveModels(defender).length > 0;

  state.pendingMelee = null;

  if (checkTotalWipeout(state)) {
    state.activeUnit = null;
    return;
  }

  if (cAliveNow && !dAliveNow) {
    // Charger may consolidate up to 3"
    charger.activated = true;
    charger.versatileExpertChoice = 'none';
    charger.unpredictableChoice = 'none';
    state.activeUnit = null;
    state.pendingConsolidation = { unitId: charger.id, maxDist: 3 };
    state.phase = 'CONSOLIDATION';
    state.activePlayer = charger.owner;
    return;
  }

  if (!cAliveNow && dAliveNow) {
    charger.activated = true;
    state.activeUnit = null;
    state.pendingConsolidation = { unitId: defender.id, maxDist: 3 };
    state.phase = 'CONSOLIDATION';
    state.activePlayer = defender.owner;
    return;
  }

  if (cAliveNow && dAliveNow) {
    // Chargers must move back and separate by 1"
    const sepPositions = computeMeleeSeparation(charger, defender, state);
    const cAlive = getAliveModels(charger);
    cAlive.forEach((m, i) => {
      if (sepPositions[i]) {
        m.x = sepPositions[i].x;
        m.y = sepPositions[i].y;
      }
    });
    addLog(state, 'movement', `${charger.name} se sépare de 1" de ${defender.name}.`, {
      actorUnitId: charger.id,
    });

    // Hit & Run Fighter check (once per round)
    if (unitHasRule(charger, 'Hit & Run Fighter', state) && !charger.hitAndRunUsedThisRound) {
      charger.hitAndRunUsedThisRound = true;
      charger.buffFlags.hitAndRunOnce = false;
      charger.activated = true;
      state.activeUnit = null;
      state.pendingConsolidation = { unitId: charger.id, maxDist: 3 };
      state.phase = 'CONSOLIDATION';
      state.activePlayer = charger.owner;
      return;
    }
  }

  finishUnitActivation(state);
}

export function dispatchAction(prevState: GameState, action: GameAction): GameState {
  const state = cloneState(prevState);
  state.lastEvents = [];

  switch (action.type) {
    case 'APPEND_AI_LOG': {
      addLog(state, 'ai', action.message, { actorUnitId: action.actorUnitId });
      return state;
    }

    case 'PLACE_OBJECTIVE': {
      if (state.phase !== 'OBJECTIVE_PLACEMENT') return prevState;
      const pt = clampToBoard({ x: action.x, y: action.y }, 0.5);
      // Outside deployment zones (12" from top and bottom edges)
      if (pt.y < 12.5 || pt.y > 35.5) return prevState;
      if (state.objectives.some((o) => dist(o, pt) < 9.0)) return prevState;

      const idx = state.objectives.length + 1;
      state.objectives.push({
        id: `obj_${idx}`,
        label: `Objectif #${idx}`,
        x: Number(pt.x.toFixed(2)),
        y: Number(pt.y.toFixed(2)),
        radius: 0.5,
        owner: null,
      });
      addLog(
        state,
        'objective',
        `${state.activePlayer === 'p1' ? state.p1Name : state.p2Name} place Objectif #${idx} en (${pt.x.toFixed(1)}", ${pt.y.toFixed(1)}").`,
      );

      if (state.objectives.length >= state.totalObjectivesToPlace) {
        state.phase = 'DEPLOYMENT';
        state.activePlayer = state.deploymentWinner;
        addLog(
          state,
          'setup',
          `Tous les objectifs sont placés. Déploiement : ${state.deploymentWinner === 'p1' ? state.p1Name : state.p2Name} déploie en premier.`,
        );
      } else {
        state.activePlayer = state.activePlayer === 'p1' ? 'p2' : 'p1';
      }
      return state;
    }

    case 'AUTO_PLACE_OBJECTIVES': {
      if (state.phase !== 'OBJECTIVE_PLACEMENT') return prevState;
      const res = generateFairObjectiveCoords(
        state.totalObjectivesToPlace,
        state.objectives,
        state.rngState,
      );
      state.objectives.push(...res.created);
      state.rngState = res.nextRng;
      state.phase = 'DEPLOYMENT';
      state.activePlayer = state.deploymentWinner;
      addLog(
        state,
        'objective',
        `Objectifs placés automatiquement (${state.objectives.length}). Début du déploiement !`,
      );
      return state;
    }

    case 'TOGGLE_UNIT_RESERVE': {
      if (state.phase !== 'DEPLOYMENT') return prevState;
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.deployed) return prevState;
      const hasScout = unitHasRule(unit, 'Scout', state);
      const hasAmbush = unitHasRule(unit, 'Ambush', state) || unitHasRule(unit, 'Infiltrate', state);
      if (action.reserveType === 'scout' && !hasScout) return prevState;
      if (action.reserveType === 'ambush' && !hasAmbush) return prevState;

      unit.reserveType = action.reserveType;
      addLog(
        state,
        'setup',
        `${unit.name} est assigné en ${action.reserveType === 'none' ? 'déploiement normal' : action.reserveType.toUpperCase()}.`,
        { actorUnitId: unit.id },
      );
      advanceDeploymentPhaseIfReady(state);
      return state;
    }

    case 'DEPLOY_UNIT': {
      if (state.phase !== 'DEPLOYMENT') return prevState;
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== state.activePlayer || unit.deployed) return prevState;

      const bounds = getDeploymentBounds(unit.owner, unit.models[0].baseRadius, false);
      const val = validateUnitPlacement(unit, action.positions, state, { bounds });
      if (!val.valid) return prevState;

      unit.models.forEach((m, i) => {
        m.x = action.positions[i].x;
        m.y = action.positions[i].y;
      });
      unit.deployed = true;
      unit.reserveType = 'none';
      addLog(
        state,
        'setup',
        `${unit.name} déployé en (${action.positions[0].x.toFixed(1)}", ${action.positions[0].y.toFixed(1)}").`,
        { actorUnitId: unit.id },
      );

      advanceDeploymentPhaseIfReady(state);
      return state;
    }

    case 'DEPLOY_RESERVE_UNIT': {
      if (state.phase !== 'SCOUT_DEPLOYMENT' && state.phase !== 'AMBUSH_DEPLOYMENT') {
        return prevState;
      }
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== state.activePlayer || unit.deployed) return prevState;

      const isScout = state.phase === 'SCOUT_DEPLOYMENT';
      if (isScout && unit.reserveType !== 'scout') return prevState;
      if (!isScout && unit.reserveType !== 'ambush') return prevState;

      const bounds = isScout
        ? getDeploymentBounds(unit.owner, unit.models[0].baseRadius, true)
        : undefined;
      const val = validateUnitPlacement(unit, action.positions, state, { bounds });
      if (!val.valid) return prevState;

      const isInfiltrate = unitHasRule(unit, 'Infiltrate', state);
      const minEnemyDist = isScout ? 9.0 : isInfiltrate ? 3.0 : 9.0;

      // Check distance from enemies
      for (const pos of action.positions) {
        const r = unit.models[0].baseRadius;
        for (const enemy of state.units) {
          if (enemy.owner === unit.owner || !enemy.deployed) continue;
          if (isScout && unitHasRule(enemy, 'Scout', state)) continue;
          for (const em of getAliveModels(enemy)) {
            const dEdge = dist(pos, em) - r - em.baseRadius;
            if (dEdge <= minEnemyDist) {
              return prevState;
            }
          }
        }
      }

      unit.models.forEach((m, i) => {
        m.x = action.positions[i].x;
        m.y = action.positions[i].y;
      });
      unit.deployed = true;
      if (!isScout) {
        unit.deployedViaAmbushThisRound = true;
        // Grant Caster tokens on round of arrival if applicable
        const casterLvl = getUnitCasterLevel(unit, state);
        if (casterLvl > 0) {
          unit.spellTokens = Math.min(6, unit.spellTokens + casterLvl);
        }
      }

      addLog(
        state,
        'setup',
        `${unit.name} arrive en ${isScout ? 'Scout' : 'Ambush'} en (${action.positions[0].x.toFixed(1)}", ${action.positions[0].y.toFixed(1)}").`,
        { actorUnitId: unit.id },
      );

      if (isScout) advanceScoutPhaseIfReady(state);
      else advanceAmbushPhaseIfReady(state);
      return state;
    }

    case 'SKIP_AMBUSH_UNIT': {
      if (state.phase !== 'AMBUSH_DEPLOYMENT') return prevState;
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== state.activePlayer || unit.deployed) return prevState;
      unit.ambushDeferredRound = state.round;
      addLog(state, 'setup', `${unit.name} reste en réserve Ambush pour un round ultérieur.`, {
        actorUnitId: unit.id,
      });
      advanceAmbushPhaseIfReady(state);
      return state;
    }

    case 'RECOVER_SHAKEN': {
      const unit = state.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== state.activePlayer || unit.activated || !unit.shaken) {
        return prevState;
      }
      unit.shaken = false;
      unit.activated = true;
      addLog(state, 'morale', `${unit.name} passe son activation à récupérer et n'est plus Shaken.`, {
        actorUnitId: unit.id,
      });
      state.activeUnit = null;
      const other: PlayerId = state.activePlayer === 'p1' ? 'p2' : 'p1';
      state.activePlayer = other;
      state.phase = 'ACTIVATION_SELECT';
      ensureActivePlayerHasUnit(state);
      return state;
    }

    case 'SELECT_ACTIVATION_UNIT': {
      if (state.phase !== 'ACTIVATION_SELECT') return prevState;
      const unit = state.units.find((u) => u.id === action.unitId);
      if (
        !unit ||
        unit.owner !== state.activePlayer ||
        !unit.deployed ||
        unit.activated ||
        getAliveModels(unit).length === 0
      ) {
        return prevState;
      }

      if (unit.shaken) {
        return dispatchAction(prevState, { type: 'RECOVER_SHAKEN', unitId: unit.id });
      }

      let boundingMaxDist: number | undefined;
      if (unitHasRule(unit, 'Bounding', state)) {
        const [d3, nextRng] = rollD3(state.rngState);
        state.rngState = nextRng;
        boundingMaxDist = d3 + 1;
        addLog(state, 'movement', `${unit.name} active Bounding : peut bouger jusqu'à ${boundingMaxDist}" (D3+1).`, {
          actorUnitId: unit.id,
          dice: [{ label: 'Bounding (D3+1)', rolls: [d3] }],
        });
      }

      unit.spellsCastThisActivation = [];
      state.activeUnit = {
        unitId: unit.id,
        subStep: 'choose_action',
        boundingUsed: false,
        boundingMaxDist,
        castUsed: false,
        mendUsed: false,
        stealthBuffUsed: false,
        precisionDebuffUsed: false,
        piercingTargetUsed: false,
        shotUsed: false,
        startPositions: getAliveModels(unit).map((m) => ({ x: m.x, y: m.y })),
        shootingWoundsTracker: {},
      };
      state.phase = 'UNIT_ACTION';
      return state;
    }

    case 'CHOOSE_VERSATILE_EXPERT': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!unit || !unitHasRule(unit, 'Versatile Expert', state)) return prevState;
      unit.versatileExpertChoice = action.choice;
      addLog(
        state,
        'combat',
        `${unit.name} (Versatile Expert) choisit : ${action.choice === 'ap' ? 'AP(+1) sur toutes ses armes' : '+1 pour toucher'}.`,
        { actorUnitId: unit.id },
      );
      return state;
    }

    case 'USE_BOUNDING': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!unit || state.activeUnit.boundingUsed || !state.activeUnit.boundingMaxDist) return prevState;

      const val = validateUnitPlacement(unit, action.positions, state, {
        maxMove: state.activeUnit.boundingMaxDist,
      });
      if (!val.valid) return prevState;

      const alive = getAliveModels(unit);
      alive.forEach((m, i) => {
        m.x = action.positions[i].x;
        m.y = action.positions[i].y;
      });
      state.activeUnit.boundingUsed = true;
      state.activeUnit.startPositions = alive.map((m) => ({ x: m.x, y: m.y }));
      addLog(state, 'movement', `${unit.name} effectue son mouvement Bounding.`, {
        actorUnitId: unit.id,
      });
      return state;
    }

    case 'SKIP_BOUNDING': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      state.activeUnit.boundingUsed = true;
      return state;
    }

    case 'CHOOSE_UNIT_ACTION': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!unit) return prevState;

      if (action.action !== 'hold' && unitHasRule(unit, 'Immobile', state)) {
        return prevState;
      }

      state.activeUnit.action = action.action;
      state.activeUnit.boundingUsed = true;

      if (action.action === 'hold') {
        state.activeUnit.subStep = 'shoot_or_cast';
        addLog(state, 'movement', `${unit.name} choisit HOLD (reste immobile).`, {
          actorUnitId: unit.id,
        });
        return state;
      }

      if (action.action === 'advance' || action.action === 'rush') {
        state.activeUnit.subStep = 'move';
        return state;
      }

      // Charge
      if (action.action === 'charge') {
        const target = state.units.find((u) => u.id === action.chargeTargetId);
        if (!target || target.owner === unit.owner || !target.deployed || getAliveModels(target).length === 0) {
          return prevState;
        }
        const chk = canUnitChargeTarget(unit, target, state);
        if (!chk.possible) return prevState;

        // Cast / pre-attack abilities before charge melee if player hasn't used them yet?
        // In GFF, Charger moves into contact, defender piles in 3", then melee executes immediately.
        const moveRes = computeChargeAndPileInPositions(unit, target, state);
        const cAlive = getAliveModels(unit);
        const dAlive = getAliveModels(target);
        cAlive.forEach((m, i) => {
          m.x = moveRes.chargerPositions[i].x;
          m.y = moveRes.chargerPositions[i].y;
        });
        dAlive.forEach((m, i) => {
          m.x = moveRes.defenderPositions[i].x;
          m.y = moveRes.defenderPositions[i].y;
        });
        unit.movedThisRound = true;
        if (unit.buffFlags.difficultTerrainOnce) {
          unit.buffFlags.difficultTerrainOnce = false;
        }

        const cCent = cAlive[0];
        emitEvent(state, {
          id: `ev_melee_${state.nextIdCounter++}`,
          type: 'melee',
          at: { x: cCent.x, y: cCent.y },
          color: '#f97316',
          createdAt: Date.now(),
        });

        const meleeDetails: string[] = [];
        const meleeDice: DiceRollRecord[] = [];
        let chargerWounds = 0;
        let defenderWounds = 0;
        let chargerScourge = 0;
        let defenderScourge = 0;

        // Unpredictable Fighter roll for both sides if applicable
        const rollUnpredictable = (u: UnitState) => {
          if (unitHasMajorityRule(u, 'Unpredictable Fighter', state) || target.buffFlags.unpredictableTargetOnce) {
            const [r, nRng] = rollD6(state.rngState);
            state.rngState = nRng;
            u.unpredictableChoice = r <= 3 ? 'ap' : 'hit';
            meleeDice.push({ label: `Unpredictable Fighter (${u.name})`, rolls: [r] });
            meleeDetails.push(
              `${u.name} (Unpredictable Fighter : ${r}) gagne ${r <= 3 ? 'AP(+1)' : '+1 pour toucher'} !`,
            );
          }
        };
        rollUnpredictable(unit);
        rollUnpredictable(target);

        // Impact(X) before either unit attacks (if not Fatigued)
        const impactVal = getUnitRuleValue(unit, 'Impact', state) ?? 0;
        if (impactVal > 0 && !unit.fatigued) {
          const [impRolls, nRng] = rollND6(state.rngState, impactVal);
          state.rngState = nRng;
          const impHits = impRolls.filter((r) => r >= 2).length;
          meleeDice.push({ label: `Impact(${impactVal}) ${unit.name} (2+)`, rolls: impRolls, target: 2 });
          if (impHits > 0 && getAliveModels(target).length > 0) {
            const impRes = resolveDirectHits(unit, target, impHits, [], state, state.rngState, false);
            state.rngState = impRes.nextRngState;
            chargerWounds += impRes.woundsDealt;
            chargerScourge += impRes.scourgeBonus;
            meleeDetails.push(`Impact(${impactVal}) inflige ${impHits} touche(s) -> ${impRes.woundsDealt} blessure(s).`);
            meleeDice.push(...impRes.diceRecords);
          }
        }

        // Check if defender has Counter (and is not Fatigued) -> strikes first with Counter weapons
        const defenderCounterWeapons: { model: ModelState; weapon: Weapon }[] = [];
        if (!target.fatigued && getAliveModels(target).length > 0) {
          for (const dm of getAliveModels(target)) {
            for (const w of getModelEffectiveWeapons(dm)) {
              if ((w.range === 0 || hasRule(w.rules, 'Assault')) && hasRule(w.rules, 'Counter')) {
                defenderCounterWeapons.push({ model: dm, weapon: w });
              }
            }
          }
        }

        if (defenderCounterWeapons.length > 0) {
          const counterRes = resolveWeaponsAttack(
            target,
            unit,
            defenderCounterWeapons,
            { mode: 'melee', isCharge: false },
            state,
            state.rngState,
          );
          defenderWounds += counterRes.woundsDealt;
          defenderScourge += counterRes.scourgeBonusWounds;
          meleeDetails.push(`Counter ! ${target.name} frappe en premier et inflige ${counterRes.woundsDealt} blessure(s).`);
          meleeDetails.push(...counterRes.details);
          meleeDice.push(...counterRes.diceRecords);
          target.fatigued = true;
        }

        // Charger melee attack (skip if charger was wiped out by Counter, or split Unwieldy if needed)
        if (getAliveModels(unit).length > 0 && getAliveModels(target).length > 0) {
          const chargerWeapons: { model: ModelState; weapon: Weapon }[] = [];
          const tAliveNow = getAliveModels(target);
          for (const cm of getAliveModels(unit)) {
            const within3 = tAliveNow.some((tm) => Math.max(0, edgeDist(cm, tm)) <= 3.05);
            if (!within3) continue;
            for (const w of getModelEffectiveWeapons(cm)) {
              if (w.range === 0 || hasRule(w.rules, 'Assault')) {
                chargerWeapons.push({ model: cm, weapon: w });
              }
            }
          }

          const cRes = resolveWeaponsAttack(
            unit,
            target,
            chargerWeapons,
            { mode: 'melee', isCharge: true },
            state,
            state.rngState,
          );
          chargerWounds += cRes.woundsDealt;
          chargerScourge += cRes.scourgeBonusWounds;
          meleeDetails.push(`${unit.name} charge ${target.name} et inflige ${cRes.woundsDealt} blessure(s) !`);
          meleeDetails.push(...cRes.details);
          meleeDice.push(...cRes.diceRecords);
          unit.fatigued = true;

          if (cRes.woundsDealt > 0) {
            emitEvent(state, {
              id: `ev_ft_${state.nextIdCounter++}`,
              type: 'float_text',
              at: { x: tAliveNow[0].x, y: tAliveNow[0].y },
              text: `-${cRes.woundsDealt} PV`,
              color: '#ef4444',
              createdAt: Date.now(),
            });
          }
        }

        addLog(
          state,
          'combat',
          `${unit.name} charge ${target.name} (mêlée)`,
          {
            actorUnitId: unit.id,
            details: meleeDetails,
            dice: meleeDice,
          },
        );

        state.pendingMelee = {
          chargerId: unit.id,
          defenderId: target.id,
          chargerWoundsDealt: chargerWounds,
          defenderWoundsDealt: defenderWounds,
          chargerScourgeBonus: chargerScourge,
          defenderScourgeBonus: defenderScourge,
          awaitingStrikeBack: false,
          defenderCanStrikeFirst: defenderCounterWeapons.length > 0,
          resolved: false,
        };

        // Check if defender still has non-Counter melee weapons & is alive -> prompt Strike Back!
        const defAliveAfter = getAliveModels(target);
        const chargerAliveAfter = getAliveModels(unit);
        const defHasRemainingMelee = defAliveAfter.some((dm) => {
          const in3 = chargerAliveAfter.some((cm) => Math.max(0, edgeDist(dm, cm)) <= 3.05);
          if (!in3) return false;
          return getModelEffectiveWeapons(dm).some(
            (w) =>
              (w.range === 0 || hasRule(w.rules, 'Assault')) &&
              (!defenderCounterWeapons.length || !hasRule(w.rules, 'Counter')),
          );
        });

        if (defAliveAfter.length > 0 && chargerAliveAfter.length > 0 && defHasRemainingMelee) {
          state.pendingMelee.awaitingStrikeBack = true;
          state.phase = 'MELEE_STRIKEBACK_PROMPT';
          state.activePlayer = target.owner;
          return state;
        }

        finalizeMeleeCombat(state);
        return state;
      }

      return prevState;
    }

    case 'COMMIT_MOVE': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      const act = state.activeUnit.action;
      if (!unit || !act || (act !== 'advance' && act !== 'rush')) return prevState;

      const { maxMove, slowedByDifficult } = getUnitMaxMove(unit, act, state, action.positions);
      const val = validateUnitPlacement(unit, action.positions, state, { maxMove });
      if (!val.valid) return prevState;

      const alive = getAliveModels(unit);
      const maxMoved = alive.reduce(
        (mx, m, i) => Math.max(mx, dist(m, action.positions[i])),
        0,
      );
      alive.forEach((m, i) => {
        m.x = action.positions[i].x;
        m.y = action.positions[i].y;
      });
      if (maxMoved > 0.02) {
        unit.movedThisRound = true;
      }
      if (unit.buffFlags.difficultTerrainOnce) {
        unit.buffFlags.difficultTerrainOnce = false;
      }
      if (act === 'rush' && unit.buffFlags.rapidRushOnce) {
        unit.buffFlags.rapidRushOnce = false;
      }

      addLog(
        state,
        'movement',
        `${unit.name} effectue ${act === 'advance' ? 'Advance' : 'Rush'} (${maxMoved.toFixed(1)}"${slowedByDifficult ? ', limité à 6" par Terrain Difficile' : ''}).`,
        { actorUnitId: unit.id },
      );

      if (act === 'rush') {
        // Rush can't shoot — allow spell/buff if any or finish directly if none
        const canStillCast =
          unit.spellTokens > 0 && getUnitCasterLevel(unit, state) > 0 && !state.activeUnit.castUsed;
        const hasAbilities =
          (unitHasRule(unit, 'Mend', state) && !state.activeUnit.mendUsed) ||
          (unitHasRule(unit, 'Stealth Buff', state) && !state.activeUnit.stealthBuffUsed) ||
          (unitHasRule(unit, 'Precision Debuff', state) && !state.activeUnit.precisionDebuffUsed) ||
          (unitHasRule(unit, 'Piercing Target', state) && !state.activeUnit.piercingTargetUsed);

        if (canStillCast || hasAbilities) {
          state.activeUnit.subStep = 'shoot_or_cast';
          state.activeUnit.shotUsed = true; // Cannot shoot after Rush!
        } else {
          finishUnitActivation(state);
        }
      } else {
        state.activeUnit.subStep = 'shoot_or_cast';
      }
      return state;
    }

    case 'CAST_SPELL': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const caster = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!caster) return prevState;
      const spell = getSpellsForFaction(caster.faction).find((s) => s.id === action.spellId);
      if (!spell) return prevState;

      const outcome = resolveSpellCast(
        caster,
        spell,
        action.targetIds,
        action.boostCasterIds ?? [],
        action.counterCasterIds ?? [],
        state,
      );
      outcome.events.forEach((ev) => emitEvent(state, ev));

      addLog(
        state,
        'spell',
        `${caster.name} lance ${spell.name} (${spell.cost} jeton${spell.cost > 1 ? 's' : ''})`,
        {
          actorUnitId: caster.id,
          details: outcome.details,
          dice: outcome.diceRecords,
        },
      );

      // Check shooting/spell morale if an enemy was wounded down to <=50%
      for (const tid of action.targetIds) {
        const enemy = state.units.find((u) => u.id === tid);
        if (enemy && enemy.owner !== caster.owner && getAliveModels(enemy).length > 0 && isUnitHalfOrLess(enemy)) {
          if (spell.targetType === 'enemy' && (spell.id === 'rapid_putrefaction' || spell.id === 'rot_wave' || spell.id === 'plague_malediction' || spell.id === 'hive_shriek' || spell.id === 'overwhelming_strike' || spell.id === 'psychic_blast')) {
            const mRes = resolveMoraleTest(enemy, state, false);
            addLog(state, 'morale', `Test de Moral (Sort) pour ${enemy.name}`, {
              actorUnitId: enemy.id,
              details: mRes.details,
              dice: mRes.diceRecords,
            });
          }
        }
      }

      if (checkTotalWipeout(state)) {
        state.activeUnit = null;
      }
      return state;
    }

    case 'USE_MEND': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      const target = state.units.find((u) => u.id === action.targetUnitId);
      if (!unit || !target || target.owner !== unit.owner || state.activeUnit.mendUsed) return prevState;
      if (!unitHasRule(unit, 'Mend', state)) return prevState;

      const uModels = getAliveModels(unit);
      const woundedTough = getAliveModels(target)
        .filter((m) => m.tough > 1 && m.wounds > 0)
        .find((tm) => uModels.some((um) => Math.max(0, edgeDist(um, tm)) <= 3.05));
      if (!woundedTough) return prevState;

      const [heal, nextRng] = rollD3(state.rngState);
      state.rngState = nextRng;
      const healed = Math.min(woundedTough.wounds, heal);
      woundedTough.wounds -= healed;
      state.activeUnit.mendUsed = true;

      addLog(state, 'spell', `${unit.name} utilise Mend sur ${target.name} : soigne ${healed} blessure(s).`, {
        actorUnitId: unit.id,
        dice: [{ label: 'Mend (D3)', rolls: [heal] }],
      });
      emitEvent(state, {
        id: `ev_heal_${state.nextIdCounter++}`,
        type: 'float_text',
        at: { x: woundedTough.x, y: woundedTough.y },
        text: `+${healed} PV`,
        color: '#22c55e',
        createdAt: Date.now(),
      });
      return state;
    }

    case 'USE_STEALTH_BUFF': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!unit || !unitHasRule(unit, 'Stealth Buff', state) || state.activeUnit.stealthBuffUsed) return prevState;
      const uModels = getAliveModels(unit);
      const affected: string[] = [];
      for (const tid of action.targetUnitIds.slice(0, 3)) {
        const ally = state.units.find((u) => u.id === tid && u.owner === unit.owner && u.deployed);
        if (!ally) continue;
        const in12 = getAliveModels(ally).some((am) => uModels.some((um) => Math.max(0, edgeDist(um, am)) <= 12.05));
        if (in12) {
          ally.buffFlags.stealthOnce = true;
          affected.push(ally.name);
        }
      }
      state.activeUnit.stealthBuffUsed = true;
      addLog(state, 'spell', `${unit.name} applique Stealth Buff à : ${affected.join(', ')}.`, { actorUnitId: unit.id });
      return state;
    }

    case 'USE_PRECISION_DEBUFF': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!unit || !unitHasRule(unit, 'Precision Debuff', state) || state.activeUnit.precisionDebuffUsed) return prevState;
      const uModels = getAliveModels(unit);
      const affected: string[] = [];
      for (const tid of action.targetUnitIds.slice(0, 3)) {
        const enemy = state.units.find((u) => u.id === tid && u.owner !== unit.owner && u.deployed);
        if (!enemy) continue;
        const valid = getAliveModels(enemy).some((em) =>
          uModels.some(
            (um) =>
              Math.max(0, edgeDist(um, em)) <= 18.05 &&
              hasModelLineOfSight(um, unit.id, unit.owner, em, enemy.id, state.units, state.terrain, false),
          ),
        );
        if (valid) {
          enemy.buffFlags.precisionDebuffOnce = true;
          affected.push(enemy.name);
        }
      }
      state.activeUnit.precisionDebuffUsed = true;
      addLog(state, 'spell', `${unit.name} applique Precision Debuff (-1 touche) sur : ${affected.join(', ')}.`, {
        actorUnitId: unit.id,
      });
      return state;
    }

    case 'USE_PIERCING_TARGET': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      const count = getUnitRuleValue(unit!, 'Piercing Target', state) ?? 1;
      if (!unit || !unitHasRule(unit, 'Piercing Target', state) || state.activeUnit.piercingTargetUsed || unit.limitedAbilitiesUsed.includes('piercing_target')) {
        return prevState;
      }
      const uModels = getAliveModels(unit);
      const affected: string[] = [];
      for (const tid of action.targetUnitIds.slice(0, count)) {
        const enemy = state.units.find((u) => u.id === tid && u.owner !== unit.owner && u.deployed);
        if (!enemy) continue;
        const valid = getAliveModels(enemy).some((em) =>
          uModels.some(
            (um) =>
              Math.max(0, edgeDist(um, em)) <= 18.05 &&
              hasModelLineOfSight(um, unit.id, unit.owner, em, enemy.id, state.units, state.terrain, false),
          ),
        );
        if (valid) {
          enemy.piercingTargetTokens += 1;
          affected.push(enemy.name);
        }
      }
      state.activeUnit.piercingTargetUsed = true;
      unit.limitedAbilitiesUsed.push('piercing_target');
      addLog(state, 'combat', `${unit.name} marque (${affected.join(', ')}) avec Piercing Target (AP+1).`, {
        actorUnitId: unit.id,
      });
      return state;
    }

    case 'FIRE_WEAPONS': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit || state.activeUnit.shotUsed) return prevState;
      const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
      if (!unit || state.activeUnit.action === 'rush') return prevState;
      if (action.assignments.length === 0 || action.assignments.length > 2) return prevState;

      // Enforce Core Rules: "may fire at up to two different targets with different weapon types"
      const isHold = state.activeUnit.action === 'hold';
      const usedWeaponIds = new Set<string>();
      if (action.assignments.length === 2) {
        const getNames = (ids: string[]) => {
          const names = new Set<string>();
          for (const m of getAliveModels(unit)) {
            for (const w of m.weapons) {
              if (ids.includes(w.id)) names.add(w.name);
            }
          }
          return names;
        };
        const set1 = getNames(action.assignments[0].weaponIds);
        const set2 = getNames(action.assignments[1].weaponIds);
        for (const n of set1) {
          if (set2.has(n)) return prevState; // Different weapon types must go to different targets
        }
      }

      const allDetails: string[] = [];
      const allDice: DiceRollRecord[] = [];
      let totalWoundsAll = 0;

      for (const assign of action.assignments) {
        const target = state.units.find((u) => u.id === assign.targetUnitId);
        if (!target || target.owner === unit.owner || !target.deployed || getAliveModels(target).length === 0) {
          continue;
        }

        const weaponInstances: { model: ModelState; weapon: Weapon }[] = [];
        for (const m of getAliveModels(unit)) {
          for (const w of getModelEffectiveWeapons(m)) {
            if (w.range > 0 && assign.weaponIds.includes(w.id) && !usedWeaponIds.has(w.id)) {
              weaponInstances.push({ model: m, weapon: w });
              usedWeaponIds.add(w.id);
            }
          }
        }
        if (weaponInstances.length === 0) continue;

        const firstM = weaponInstances[0].model;
        const firstT = getAliveModels(target)[0];
        if (firstM && firstT) {
          emitEvent(state, {
            id: `ev_shot_${state.nextIdCounter++}`,
            type: 'shot',
            from: { x: firstM.x, y: firstM.y },
            to: { x: firstT.x, y: firstT.y },
            color: unit.owner === 'p1' ? '#84cc16' : '#38bdf8',
            createdAt: Date.now(),
          });
        }

        const res = resolveWeaponsAttack(
          unit,
          target,
          weaponInstances,
          { mode: 'shooting', isHold },
          state,
          state.rngState,
        );

        totalWoundsAll += res.woundsDealt;
        allDetails.push(...res.details);
        allDice.push(...res.diceRecords);

        if (res.blastCenter) {
          emitEvent(state, {
            id: `ev_blast_${state.nextIdCounter++}`,
            type: 'blast',
            at: res.blastCenter,
            radius: 3.0,
            color: '#f59e0b',
            createdAt: Date.now(),
          });
        }

        if (res.woundsDealt > 0 && firstT) {
          emitEvent(state, {
            id: `ev_ft_${state.nextIdCounter++}`,
            type: 'float_text',
            at: { x: firstT.x, y: firstT.y },
            text: `-${res.woundsDealt} PV`,
            color: '#ef4444',
            createdAt: Date.now(),
          });
        }

        const prevTrack = state.activeUnit.shootingWoundsTracker[target.id] ?? { wounds: 0, scourge: 0 };
        state.activeUnit.shootingWoundsTracker[target.id] = {
          wounds: prevTrack.wounds + res.woundsDealt,
          scourge: prevTrack.scourge + res.scourgeBonusWounds,
        };
      }

      state.activeUnit.shotUsed = true;
      addLog(
        state,
        'combat',
        `${unit.name} ouvre le feu (${totalWoundsAll} blessure(s) infligée(s)).`,
        {
          actorUnitId: unit.id,
          details: allDetails,
          dice: allDice,
        },
      );

      if (checkTotalWipeout(state)) {
        state.activeUnit = null;
        return state;
      }

      finishUnitActivation(state);
      return state;
    }

    case 'SKIP_SHOOTING':
    case 'END_ACTIVATION': {
      if (state.phase !== 'UNIT_ACTION' || !state.activeUnit) return prevState;
      finishUnitActivation(state);
      return state;
    }

    case 'RESOLVE_STRIKE_BACK': {
      if (state.phase !== 'MELEE_STRIKEBACK_PROMPT' || !state.pendingMelee) return prevState;
      const pm = state.pendingMelee;
      const charger = state.units.find((u) => u.id === pm.chargerId);
      const defender = state.units.find((u) => u.id === pm.defenderId);
      if (!charger || !defender) {
        state.pendingMelee = null;
        finishUnitActivation(state);
        return prevState;
      }

      if (action.strikeBack) {
        const dAlive = getAliveModels(defender);
        const cAlive = getAliveModels(charger);
        const strikeWeapons: { model: ModelState; weapon: Weapon }[] = [];
        for (const dm of dAlive) {
          const in3 = cAlive.some((cm) => Math.max(0, edgeDist(dm, cm)) <= 3.05);
          if (!in3) continue;
          for (const w of getModelEffectiveWeapons(dm)) {
            if (
              (w.range === 0 || hasRule(w.rules, 'Assault')) &&
              (!pm.defenderCanStrikeFirst || !hasRule(w.rules, 'Counter'))
            ) {
              strikeWeapons.push({ model: dm, weapon: w });
            }
          }
        }

        const res = resolveWeaponsAttack(
          defender,
          charger,
          strikeWeapons,
          { mode: 'melee', isCharge: false },
          state,
          state.rngState,
        );
        pm.defenderWoundsDealt += res.woundsDealt;
        pm.defenderScourgeBonus += res.scourgeBonusWounds;
        defender.fatigued = true;

        addLog(
          state,
          'combat',
          `${defender.name} riposte contre ${charger.name} : ${res.woundsDealt} blessure(s) !`,
          {
            actorUnitId: defender.id,
            details: res.details,
            dice: res.diceRecords,
          },
        );

        if (res.woundsDealt > 0 && cAlive[0]) {
          emitEvent(state, {
            id: `ev_ft_${state.nextIdCounter++}`,
            type: 'float_text',
            at: { x: cAlive[0].x, y: cAlive[0].y },
            text: `-${res.woundsDealt} PV`,
            color: '#ef4444',
            createdAt: Date.now(),
          });
        }
      } else {
        addLog(state, 'combat', `${defender.name} choisit de ne pas riposter.`, {
          actorUnitId: defender.id,
        });
      }

      finalizeMeleeCombat(state);
      return state;
    }

    case 'COMMIT_CONSOLIDATION': {
      if (state.phase !== 'CONSOLIDATION' || !state.pendingConsolidation) return prevState;
      const unit = state.units.find((u) => u.id === state.pendingConsolidation!.unitId);
      if (!unit) return prevState;
      const val = validateUnitPlacement(unit, action.positions, state, {
        maxMove: state.pendingConsolidation.maxDist,
      });
      if (!val.valid) return prevState;

      getAliveModels(unit).forEach((m, i) => {
        m.x = action.positions[i].x;
        m.y = action.positions[i].y;
      });
      addLog(state, 'movement', `${unit.name} consolide jusqu'à 3".`, { actorUnitId: unit.id });
      state.pendingConsolidation = null;
      finishUnitActivation(state);
      return state;
    }

    case 'SKIP_CONSOLIDATION': {
      if (state.phase !== 'CONSOLIDATION' || !state.pendingConsolidation) return prevState;
      state.pendingConsolidation = null;
      finishUnitActivation(state);
      return state;
    }

    case 'RESOLVE_PUSH': {
      if (state.phase !== 'PUSH_PROMPT' || !state.pendingPush) return prevState;
      const pp = state.pendingPush;
      const target = state.units.find((u) => u.id === pp.targetUnitId);
      if (!action.skip && target && action.pushModelId && action.newPos) {
        const alive = getAliveModels(target);
        const pm = alive.find((m) => m.id === action.pushModelId);
        if (pm && dist(pm, action.newPos) <= 2.08) {
          const clamped = clampToBoard(action.newPos, pm.baseRadius);
          pm.x = clamped.x;
          pm.y = clamped.y;
          // Place other models within 1" of pushed model
          const others = alive.filter((m) => m.id !== pm.id);
          if (others.length > 0) {
            const form = computeSquadFormation(clamped, alive.length, pm.baseRadius, state, target.id);
            others.forEach((om, idx) => {
              const p = form[idx + 1] ?? clamped;
              om.x = p.x;
              om.y = p.y;
            });
          }
          addLog(state, 'movement', `${target.name} est repoussé de jusqu'à 2" !`, {
            actorUnitId: target.id,
          });
        }
      }
      state.pendingPush = null;
      finishUnitActivation(state);
      return state;
    }
  }
}
