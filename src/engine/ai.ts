import { calculateExpectedDamage } from './combat';
import {
  BOARD_SIZE,
  canUnitChargeTarget,
  clampToBoard,
  computeSquadFormation,
  dist,
  edgeDist,
  getUnitCenter,
  getUnitDistance,
  getUnitMaxMove,
  hasModelLineOfSight,
  pointInPolygon,
  validateUnitPlacement,
} from './geometry';
import {
  getAliveModels,
  getModelEffectiveWeapons,
  getUnitCasterLevel,
  getUnitRangedWeapons,
  hasRule,
  unitHasRule,
} from './ruleHelpers';
import { getDeploymentBounds } from './rules';
import { canCasterTargetUnit, getSpellsForFaction } from './spells';
import type {
  GameAction,
  GameState,
  PlayerId,
  UnitState,
  Vec2,
} from './types';

export interface AiDecision {
  action: GameAction;
  reasoning?: string;
}

function getAllObjectivesScoreValue(
  positions: Vec2[],
  radii: number[],
  player: PlayerId,
  state: GameState,
): number {
  let score = 0;
  for (const obj of state.objectives) {
    const within3 = positions.some(
      (p, i) => dist(p, obj) - radii[i] - obj.radius <= 3.0,
    );
    if (within3) {
      if (obj.owner === player) score += 16;
      else if (obj.owner === null) score += 45;
      else score += 55;
    }
  }
  return score;
}

function getCoverScoreAt(positions: Vec2[], state: GameState): number {
  const coverPolys = state.terrain.filter((t) => t.type === 'cover');
  if (coverPolys.length === 0) return 0;
  let inside = 0;
  for (const p of positions) {
    if (coverPolys.some((c) => pointInPolygon(p, c.points))) inside++;
  }
  return inside > positions.length / 2 ? 12 : 0;
}

function findBestTargetObjective(unit: UnitState, state: GameState) {
  const center = getUnitCenter(unit);
  const enemies = state.units.filter(
    (u) => u.owner !== unit.owner && u.deployed && getAliveModels(u).length > 0,
  );
  let bestObj = state.objectives[0];
  let bestScore = -Infinity;

  for (const obj of state.objectives) {
    const d = dist(center, obj);
    const needBonus = obj.owner === unit.owner ? 5 : obj.owner === null ? 35 : 48;
    const enemyNear = enemies.some((e) =>
      getAliveModels(e).some((em) => dist(em, obj) - em.baseRadius - obj.radius <= 3.5),
    );
    const s = needBonus - d * 1.1 + (enemyNear && obj.owner !== unit.owner ? 10 : 0);
    if (s > bestScore) {
      bestScore = s;
      bestObj = obj;
    }
  }
  return bestObj;
}

function sampleCandidatePositionsForUnit(
  unit: UnitState,
  maxMove: number,
  state: GameState,
): Vec2[][] {
  const alive = getAliveModels(unit);
  if (alive.length === 0 || maxMove <= 0) return [];
  const center = getUnitCenter(unit);
  const radii = alive.map((m) => m.baseRadius);
  const candidates: Vec2[][] = [];

  const tryGoal = (goal: Vec2, distFrac = 1.0) => {
    const d = dist(center, goal);
    if (d < 0.1) return;
    const step = Math.min(maxMove * distFrac, d);
    const ang = Math.atan2(goal.y - center.y, goal.x - center.x);
    const shifted = alive.map((m) =>
      clampToBoard(
        { x: m.x + Math.cos(ang) * step, y: m.y + Math.sin(ang) * step },
        m.baseRadius,
      ),
    );
    // Check actual move cap (accounting for difficult terrain!)
    const { maxMove: actualMax } = getUnitMaxMove(unit, maxMove > 8 ? 'rush' : 'advance', state, shifted);
    if (shifted.every((p, i) => dist(alive[i], p) <= actualMax + 0.05)) {
      if (validateUnitPlacement(unit, shifted, state, { maxMove: actualMax }).valid) {
        candidates.push(shifted);
        return;
      }
    }
    // Try half step or formation around shifted center
    const halfStep = Math.min(actualMax * 0.85, step * 0.75);
    const goalCenter = {
      x: center.x + Math.cos(ang) * halfStep,
      y: center.y + Math.sin(ang) * halfStep,
    };
    const form = computeSquadFormation(goalCenter, alive.length, radii[0], state, unit.id);
    if (validateUnitPlacement(unit, form, state, { maxMove: actualMax }).valid) {
      candidates.push(form);
    }
  };

  // Sample toward objectives
  for (const obj of state.objectives) {
    tryGoal(obj, 1.0);
    tryGoal(obj, 0.55);
  }

  // Sample toward cover terrain polygons near unit
  for (const t of state.terrain) {
    if (t.type !== 'cover') continue;
    const cx = t.points.reduce((s, p) => s + p.x, 0) / t.points.length;
    const cy = t.points.reduce((s, p) => s + p.y, 0) / t.points.length;
    if (dist(center, { x: cx, y: cy }) <= maxMove + 6) {
      tryGoal({ x: cx, y: cy }, 1.0);
    }
  }

  // Sample 8 compass directions
  for (let a = 0; a < 8; a++) {
    const rad = (a / 8) * Math.PI * 2;
    tryGoal(
      {
        x: center.x + Math.cos(rad) * maxMove,
        y: center.y + Math.sin(rad) * maxMove,
      },
      1.0,
    );
  }

  // Sample directly toward closest enemy at weapon range
  const enemies = state.units.filter(
    (u) => u.owner !== unit.owner && u.deployed && getAliveModels(u).length > 0,
  );
  for (const e of enemies.slice(0, 3)) {
    const ec = getUnitCenter(e);
    tryGoal(ec, 1.0);
  }

  return candidates;
}

interface PlanScore {
  score: number;
  action: 'hold' | 'advance' | 'rush' | 'charge';
  targetId?: string;
  movePositions?: Vec2[];
  reasoning: string;
}

function evaluateBestPlanForUnit(unit: UnitState, state: GameState): PlanScore {
  const alive = getAliveModels(unit);
  const radii = alive.map((m) => m.baseRadius);
  const enemies = state.units.filter(
    (u) => u.owner !== unit.owner && u.deployed && getAliveModels(u).length > 0,
  );
  const rangedWeapons = getUnitRangedWeapons(unit);
  const currentPos = alive.map((m) => ({ x: m.x, y: m.y }));
  const nearestObj = findBestTargetObjective(unit, state);
  const immobile = unitHasRule(unit, 'Immobile', state);

  let best: PlanScore = {
    score: -999,
    action: 'hold',
    reasoning: `${unit.name} tient sa position.`,
  };

  // 1. Evaluate HOLD
  {
    const objVal = getAllObjectivesScoreValue(currentPos, radii, unit.owner, state);
    let bestDmg = 0;
    let bestTarget: UnitState | null = null;
    for (const e of enemies) {
      const rep = calculateExpectedDamage(unit, e, 'shooting', state, false, true);
      if (rep.expectedWounds > bestDmg) {
        bestDmg = rep.expectedWounds;
        bestTarget = e;
      }
    }
    const indirectBonus = rangedWeapons.some((w) => hasRule(w.rules, 'Indirect')) ? 8 : 0;
    const coverBonus = getCoverScoreAt(currentPos, state);
    const total = objVal + bestDmg * 18 + coverBonus + (bestDmg > 0 ? indirectBonus : 0);
    best = {
      score: total,
      action: 'hold',
      targetId: bestTarget?.id,
      reasoning: bestTarget
        ? `${unit.name} tient sa position et vise ${bestTarget.name} (espérance : ${bestDmg.toFixed(1)} dégâts)`
        : `${unit.name} sécurise sa position`,
    };
  }

  if (immobile) return best;

  // 2. Evaluate CHARGE
  for (const e of enemies) {
    const chk = canUnitChargeTarget(unit, e, state);
    if (!chk.possible) continue;
    const meleeRep = calculateExpectedDamage(unit, e, 'melee', state, true, false);
    const counterThreat = calculateExpectedDamage(e, unit, 'melee', state, false, false);

    // Avoid suicidal charges unless securing an objective or dealing heavy damage
    const eCenter = getUnitCenter(e);
    const nearObjDist = nearestObj ? dist(eCenter, nearestObj) : 20;
    const objBonus = nearObjDist <= 4.5 ? 28 : 0;
    const killBonus = meleeRep.expectedKills >= 1 ? 16 : 0;
    const suicidePenalty =
      counterThreat.expectedWounds > alive.reduce((s, m) => s + (m.tough - m.wounds), 0) * 0.85 &&
      meleeRep.expectedWounds < 1.5
        ? 25
        : 0;

    const total = meleeRep.expectedWounds * 22 + killBonus + objBonus - counterThreat.expectedWounds * 6 - suicidePenalty;
    if (total > best.score) {
      best = {
        score: total,
        action: 'charge',
        targetId: e.id,
        reasoning: `${unit.name} charge ${e.name} (espérance : ${meleeRep.expectedWounds.toFixed(1)} dégâts${nearestObj ? `, ${nearestObj.label} à ${nearObjDist.toFixed(1)}"` : ''})`,
      };
    }
  }

  // 3. Evaluate ADVANCE + Shoot
  if (rangedWeapons.length > 0) {
    const { maxMove } = getUnitMaxMove(unit, 'advance', state);
    const samples = sampleCandidatePositionsForUnit(unit, maxMove, state);
    for (const pos of samples) {
      const objVal = getAllObjectivesScoreValue(pos, radii, unit.owner, state);
      const coverVal = getCoverScoreAt(pos, state);
      let bestDmg = 0;
      let bestTarget: UnitState | null = null;
      for (const e of enemies) {
        const rep = calculateExpectedDamage(unit, e, 'shooting', state, false, false, pos);
        if (rep.expectedWounds > bestDmg) {
          bestDmg = rep.expectedWounds;
          bestTarget = e;
        }
      }
      // Small pull toward nearest objective even if not within 3" yet
      const avgC = pos.reduce((s, p) => ({ x: s.x + p.x / pos.length, y: s.y + p.y / pos.length }), { x: 0, y: 0 });
      const distPull = nearestObj ? Math.max(0, 24 - dist(avgC, nearestObj)) * 0.7 : 0;

      const total = objVal + coverVal + bestDmg * 18 + distPull;
      if (total > best.score) {
        best = {
          score: total,
          action: 'advance',
          targetId: bestTarget?.id,
          movePositions: pos,
          reasoning: bestTarget
            ? `${unit.name} avance${coverVal > 0 ? ' à couvert' : ''} et tire sur ${bestTarget.name} (espérance : ${bestDmg.toFixed(1)} dégâts)`
            : `${unit.name} avance vers ${nearestObj?.label ?? 'le centre'}`,
        };
      }
    }
  }

  // 4. Evaluate RUSH (especially strong for melee units or grabbing objectives)
  {
    const { maxMove } = getUnitMaxMove(unit, 'rush', state);
    const samples = sampleCandidatePositionsForUnit(unit, maxMove, state);
    for (const pos of samples) {
      const objVal = getAllObjectivesScoreValue(pos, radii, unit.owner, state);
      const coverVal = getCoverScoreAt(pos, state);
      const avgC = pos.reduce((s, p) => ({ x: s.x + p.x / pos.length, y: s.y + p.y / pos.length }), { x: 0, y: 0 });
      const distPull = nearestObj ? Math.max(0, 30 - dist(avgC, nearestObj)) * 1.15 : 0;
      // Melee units want to close distance toward closest enemy
      const minEnemyDist = enemies.reduce((mn, e) => Math.min(mn, dist(avgC, getUnitCenter(e))), 48);
      const meleeCloseBonus = rangedWeapons.length === 0 ? Math.max(0, 24 - minEnemyDist) * 0.9 : 0;

      const total = objVal + coverVal * 0.6 + distPull + meleeCloseBonus;
      if (total > best.score) {
        best = {
          score: total,
          action: 'rush',
          movePositions: pos,
          reasoning: `${unit.name} effectue un Rush vers ${nearestObj?.label ?? 'l’ennemi'}`,
        };
      }
    }
  }

  return best;
}

function findBestShootingAssignments(unit: UnitState, state: GameState, isHold: boolean) {
  const alive = getAliveModels(unit);
  const enemies = state.units.filter(
    (u) => u.owner !== unit.owner && u.deployed && getAliveModels(u).length > 0,
  );
  if (enemies.length === 0) return [];

  const increasedRange = unitHasRule(unit, 'Increased Shooting Range', state) ? 6 : 0;

  // Score each enemy target
  const scoredEnemies = enemies
    .map((e) => ({
      enemy: e,
      rep: calculateExpectedDamage(unit, e, 'shooting', state, false, isHold),
    }))
    .filter((x) => x.rep.inRange && x.rep.hasLoS)
    .sort((a, b) => b.rep.expectedWounds - a.rep.expectedWounds);

  if (scoredEnemies.length === 0) return [];

  const primary = scoredEnemies[0].enemy;
  const primaryWeapons: string[] = [];
  const secondaryWeaponMap = new Map<string, string[]>();

  for (const m of alive) {
    for (const w of getModelEffectiveWeapons(m)) {
      if (w.range <= 0) continue;
      const effRange = w.range + increasedRange;
      const wIndirect = hasRule(w.rules, 'Indirect') && isHold;
      const canHitPrimary = getAliveModels(primary).some(
        (tm) =>
          Math.max(0, edgeDist(m, tm)) <= effRange + 0.05 &&
          hasModelLineOfSight(m, unit.id, unit.owner, tm, primary.id, state.units, state.terrain, wIndirect),
      );
      if (canHitPrimary) {
        primaryWeapons.push(w.id);
      } else {
        // Assign to next best reachable target with a weapon type not used on primary
        for (const cand of scoredEnemies.slice(1)) {
          const canHitCand = getAliveModels(cand.enemy).some(
            (tm) =>
              Math.max(0, edgeDist(m, tm)) <= effRange + 0.05 &&
              hasModelLineOfSight(m, unit.id, unit.owner, tm, cand.enemy.id, state.units, state.terrain, wIndirect),
          );
          if (canHitCand) {
            const list = secondaryWeaponMap.get(cand.enemy.id) ?? [];
            list.push(w.id);
            secondaryWeaponMap.set(cand.enemy.id, list);
            break;
          }
        }
      }
    }
  }

  const assignments: { targetUnitId: string; weaponIds: string[] }[] = [];
  if (primaryWeapons.length > 0) {
    assignments.push({ targetUnitId: primary.id, weaponIds: primaryWeapons });
  }

  // Only add secondary if it has different weapon type names from primary
  const primaryNames = new Set<string>();
  for (const m of alive) {
    for (const w of m.weapons) {
      if (primaryWeapons.includes(w.id)) primaryNames.add(w.name);
    }
  }

  for (const [tid, wIds] of secondaryWeaponMap.entries()) {
    const filtered = wIds.filter((wid) => {
      for (const m of alive) {
        const found = m.weapons.find((w) => w.id === wid);
        if (found && !primaryNames.has(found.name)) return true;
      }
      return false;
    });
    if (filtered.length > 0 && assignments.length < 2) {
      assignments.push({ targetUnitId: tid, weaponIds: filtered });
    }
  }

  return assignments;
}

export function decideNextAiAction(state: GameState): AiDecision | null {
  const ai = state.activePlayer;

  if (state.phase === 'GAME_OVER') return null;

  if (state.phase === 'OBJECTIVE_PLACEMENT') {
    return { action: { type: 'AUTO_PLACE_OBJECTIVES' } };
  }

  if (state.phase === 'DEPLOYMENT') {
    const undeployed = state.units.filter(
      (u) => u.owner === ai && !u.deployed && u.reserveType === 'none',
    );
    if (undeployed.length === 0) return null;

    // Reserve Ambush / Scout units smartly if AI has at least 2 regular units left or deployed
    const totalOwned = state.units.filter((u) => u.owner === ai);
    const onBoardOrRegular = totalOwned.filter((u) => u.reserveType !== 'ambush').length;

    const ambushCand = undeployed.find(
      (u) => (unitHasRule(u, 'Ambush', state) || unitHasRule(u, 'Infiltrate', state)) && onBoardOrRegular >= 2,
    );
    if (ambushCand) {
      return {
        action: { type: 'TOGGLE_UNIT_RESERVE', unitId: ambushCand.id, reserveType: 'ambush' },
        reasoning: `IA garde ${ambushCand.name} en réserve Ambush.`,
      };
    }

    const scoutCand = undeployed.find((u) => unitHasRule(u, 'Scout', state));
    if (scoutCand) {
      return {
        action: { type: 'TOGGLE_UNIT_RESERVE', unitId: scoutCand.id, reserveType: 'scout' },
        reasoning: `IA garde ${scoutCand.name} pour le déploiement avancé Scout.`,
      };
    }

    const unit = undeployed[0];
    const r = unit.models[0].baseRadius;
    const bounds = getDeploymentBounds(ai, r, false);
    const deployedCount = state.units.filter((u) => u.owner === ai && u.deployed).length;
    const laneX = 8 + ((deployedCount * 11) % 32);
    const targetY = ai === 'p2' ? bounds.maxY - 1.5 : bounds.minY + 1.5;

    for (let dx = 0; dx <= 20; dx += 3) {
      const candidateX = Math.max(bounds.minX + 1, Math.min(bounds.maxX - 1, laneX + (dx % 2 === 0 ? dx : -dx)));
      const pos = computeSquadFormation(
        { x: candidateX, y: targetY },
        unit.startingSize,
        r,
        state,
        unit.id,
        bounds,
      );
      if (validateUnitPlacement(unit, pos, state, { bounds }).valid) {
        return {
          action: { type: 'DEPLOY_UNIT', unitId: unit.id, positions: pos },
          reasoning: `IA déploie ${unit.name} face aux objectifs.`,
        };
      }
    }
  }

  if (state.phase === 'SCOUT_DEPLOYMENT' || state.phase === 'AMBUSH_DEPLOYMENT') {
    const isScout = state.phase === 'SCOUT_DEPLOYMENT';
    const candidates = state.units.filter(
      (u) =>
        u.owner === ai &&
        !u.deployed &&
        u.reserveType === (isScout ? 'scout' : 'ambush') &&
        (isScout || u.ambushDeferredRound !== state.round),
    );
    if (candidates.length === 0) return null;

    const unit = candidates[0];
    const r = unit.models[0].baseRadius;
    const bounds = isScout ? getDeploymentBounds(ai, r, true) : undefined;
    const minEnemyDist = isScout ? 9.2 : unitHasRule(unit, 'Infiltrate', state) ? 3.2 : 9.2;

    // Try near neutral/enemy objectives
    const sortedObjs = [...state.objectives].sort((a, b) => {
      const sa = a.owner === ai ? 1 : 0;
      const sb = b.owner === ai ? 1 : 0;
      return sa - sb;
    });

    const anchors: Vec2[] = [
      ...sortedObjs.map((o) => ({ x: o.x, y: o.y })),
      { x: 12, y: 24 },
      { x: 36, y: 24 },
      { x: 24, y: 24 },
    ];

    for (const anchor of anchors) {
      for (let rad = 1; rad <= 12; rad += 2.5) {
        for (let a = 0; a < 8; a++) {
          const ang = (a / 8) * Math.PI * 2;
          const pt = { x: anchor.x + Math.cos(ang) * rad, y: anchor.y + Math.sin(ang) * rad };
          const pos = computeSquadFormation(pt, unit.startingSize, r, state, unit.id, bounds);
          if (!validateUnitPlacement(unit, pos, state, { bounds }).valid) continue;

          const safeEnemyDist = pos.every((p) =>
            state.units
              .filter((e) => e.owner !== ai && e.deployed && (!isScout || !unitHasRule(e, 'Scout', state)))
              .every((e) => getAliveModels(e).every((em) => dist(p, em) - r - em.baseRadius > minEnemyDist)),
          );
          if (safeEnemyDist) {
            return {
              action: { type: 'DEPLOY_RESERVE_UNIT', unitId: unit.id, positions: pos },
              reasoning: `IA déploie ${unit.name} (${isScout ? 'Scout' : 'Ambush'}) près de (${pt.x.toFixed(0)}", ${pt.y.toFixed(0)}").`,
            };
          }
        }
      }
    }

    if (!isScout) {
      return {
        action: { type: 'SKIP_AMBUSH_UNIT', unitId: unit.id },
        reasoning: `IA diffère l'Ambush de ${unit.name}.`,
      };
    }
  }

  if (state.phase === 'ACTIVATION_SELECT') {
    const unactivated = state.units.filter(
      (u) => u.owner === ai && u.deployed && !u.activated && getAliveModels(u).length > 0,
    );
    if (unactivated.length === 0) return null;

    let bestUnit = unactivated[0];
    let bestScore = -Infinity;
    let bestPlan: PlanScore | null = null;

    for (const u of unactivated) {
      if (u.shaken) {
        const s = 10;
        if (s > bestScore) {
          bestScore = s;
          bestUnit = u;
          bestPlan = null;
        }
      } else {
        const p = evaluateBestPlanForUnit(u, state);
        if (p.score > bestScore) {
          bestScore = p.score;
          bestUnit = u;
          bestPlan = p;
        }
      }
    }

    if (bestUnit.shaken) {
      return {
        action: { type: 'RECOVER_SHAKEN', unitId: bestUnit.id },
        reasoning: `IA fait récupérer ${bestUnit.name} (Shaken).`,
      };
    }

    return {
      action: { type: 'SELECT_ACTIVATION_UNIT', unitId: bestUnit.id },
      reasoning: bestPlan?.reasoning ?? `IA active ${bestUnit.name}.`,
    };
  }

  if (state.phase === 'UNIT_ACTION' && state.activeUnit) {
    const unit = state.units.find((u) => u.id === state.activeUnit!.unitId);
    if (!unit) return null;

    // 1. Versatile Expert choice before acting
    if (unitHasRule(unit, 'Versatile Expert', state) && unit.versatileExpertChoice === 'none') {
      const enemies = state.units.filter(
        (u) => u.owner !== ai && u.deployed && getAliveModels(u).length > 0,
      );
      const avgDef =
        enemies.length > 0
          ? enemies.reduce((s, e) => s + e.defense, 0) / enemies.length
          : 4;
      return {
        action: { type: 'CHOOSE_VERSATILE_EXPERT', choice: avgDef <= 3.5 ? 'ap' : 'hit' },
      };
    }

    // 2. Bounding move if available
    if (!state.activeUnit.boundingUsed && state.activeUnit.boundingMaxDist) {
      const obj = findBestTargetObjective(unit, state);
      const alive = getAliveModels(unit);
      if (obj && alive.length > 0) {
        const center = getUnitCenter(unit);
        const ang = Math.atan2(obj.y - center.y, obj.x - center.x);
        const step = Math.min(state.activeUnit.boundingMaxDist, dist(center, obj));
        const pos = alive.map((m) =>
          clampToBoard({ x: m.x + Math.cos(ang) * step, y: m.y + Math.sin(ang) * step }, m.baseRadius),
        );
        if (validateUnitPlacement(unit, pos, state, { maxMove: state.activeUnit.boundingMaxDist }).valid) {
          return { action: { type: 'USE_BOUNDING', positions: pos } };
        }
      }
      return { action: { type: 'SKIP_BOUNDING' } };
    }

    // 3. Choose Action
    if (state.activeUnit.subStep === 'choose_action') {
      const plan = evaluateBestPlanForUnit(unit, state);
      return {
        action: {
          type: 'CHOOSE_UNIT_ACTION',
          action: plan.action,
          chargeTargetId: plan.action === 'charge' ? plan.targetId : undefined,
        },
        reasoning: plan.reasoning,
      };
    }

    // 4. Move
    if (state.activeUnit.subStep === 'move') {
      const plan = evaluateBestPlanForUnit(unit, state);
      if (plan.movePositions && (plan.action === 'advance' || plan.action === 'rush')) {
        return {
          action: { type: 'COMMIT_MOVE', positions: plan.movePositions },
        };
      }
      const { maxMove } = getUnitMaxMove(unit, state.activeUnit.action ?? 'advance', state);
      const samples = sampleCandidatePositionsForUnit(unit, maxMove, state);
      if (samples.length > 0) {
        return { action: { type: 'COMMIT_MOVE', positions: samples[0] } };
      }
      return {
        action: {
          type: 'COMMIT_MOVE',
          positions: getAliveModels(unit).map((m) => ({ x: m.x, y: m.y })),
        },
      };
    }

    // 5. Abilities, Spells & Shooting
    if (state.activeUnit.subStep === 'shoot_or_cast') {
      // Mend
      if (!state.activeUnit.mendUsed && unitHasRule(unit, 'Mend', state)) {
        const uModels = getAliveModels(unit);
        const injuredAlly = state.units.find(
          (a) =>
            a.owner === ai &&
            a.deployed &&
            getAliveModels(a).some(
              (am) =>
                am.tough > 1 &&
                am.wounds > 0 &&
                uModels.some((um) => Math.max(0, edgeDist(um, am)) <= 3.05),
            ),
        );
        if (injuredAlly) {
          return { action: { type: 'USE_MEND', targetUnitId: injuredAlly.id } };
        }
      }

      // Stealth Buff
      if (!state.activeUnit.stealthBuffUsed && unitHasRule(unit, 'Stealth Buff', state)) {
        const uModels = getAliveModels(unit);
        const allies = state.units
          .filter(
            (a) =>
              a.owner === ai &&
              a.deployed &&
              !a.buffFlags.stealthOnce &&
              getAliveModels(a).some((am) => uModels.some((um) => Math.max(0, edgeDist(um, am)) <= 12.05)),
          )
          .slice(0, 3)
          .map((a) => a.id);
        if (allies.length > 0) {
          return { action: { type: 'USE_STEALTH_BUFF', targetUnitIds: allies } };
        }
      }

      // Cast Spells
      if (unit.spellTokens > 0 && getUnitCasterLevel(unit, state) > 0) {
        const spells = getSpellsForFaction(unit.faction)
          .filter((s) => s.cost <= unit.spellTokens && !unit.spellsCastThisActivation.includes(s.id))
          .sort((a, b) => b.cost - a.cost);
        for (const sp of spells) {
          const validTargets = state.units
            .filter((t) => canCasterTargetUnit(unit, t, sp, state).valid)
            .sort((a, b) => getUnitDistance(unit, a) - getUnitDistance(unit, b))
            .slice(0, sp.maxTargets)
            .map((t) => t.id);
          if (validTargets.length > 0) {
            return {
              action: { type: 'CAST_SPELL', spellId: sp.id, targetIds: validTargets },
              reasoning: `${unit.name} lance le sort ${sp.name}.`,
            };
          }
        }
      }

      // Shooting
      if (!state.activeUnit.shotUsed && state.activeUnit.action !== 'rush') {
        const assignments = findBestShootingAssignments(
          unit,
          state,
          state.activeUnit.action === 'hold',
        );
        if (assignments.length > 0) {
          return {
            action: { type: 'FIRE_WEAPONS', assignments },
          };
        }
      }

      return { action: { type: 'END_ACTIVATION' } };
    }
  }

  if (state.phase === 'MELEE_STRIKEBACK_PROMPT' && state.pendingMelee) {
    const def = state.units.find((u) => u.id === state.pendingMelee!.defenderId);
    const strikeBack = Boolean(def && !def.fatigued);
    return {
      action: { type: 'RESOLVE_STRIKE_BACK', strikeBack },
      reasoning: def ? `${def.name} ${strikeBack ? 'riposte en mêlée' : 'préserve son énergie (Fatigued)'}.` : undefined,
    };
  }

  if (state.phase === 'CONSOLIDATION' && state.pendingConsolidation) {
    const unit = state.units.find((u) => u.id === state.pendingConsolidation!.unitId);
    if (unit) {
      const obj = findBestTargetObjective(unit, state);
      const alive = getAliveModels(unit);
      if (obj && alive.length > 0) {
        const c = getUnitCenter(unit);
        const ang = Math.atan2(obj.y - c.y, obj.x - c.x);
        const step = Math.min(state.pendingConsolidation.maxDist, dist(c, obj));
        const pos = alive.map((m) =>
          clampToBoard({ x: m.x + Math.cos(ang) * step, y: m.y + Math.sin(ang) * step }, m.baseRadius),
        );
        if (validateUnitPlacement(unit, pos, state, { maxMove: state.pendingConsolidation.maxDist }).valid) {
          return { action: { type: 'COMMIT_CONSOLIDATION', positions: pos } };
        }
      }
    }
    return { action: { type: 'SKIP_CONSOLIDATION' } };
  }

  if (state.phase === 'PUSH_PROMPT' && state.pendingPush) {
    const target = state.units.find((u) => u.id === state.pendingPush!.targetUnitId);
    if (target) {
      const tm = getAliveModels(target)[0];
      const nearObj = state.objectives.find(
        (o) => tm && dist(tm, o) - tm.baseRadius - o.radius <= 3.5,
      );
      if (tm && nearObj) {
        const ang = Math.atan2(tm.y - nearObj.y, tm.x - nearObj.x);
        const newPos = clampToBoard(
          { x: tm.x + Math.cos(ang) * 1.9, y: tm.y + Math.sin(ang) * 1.9 },
          tm.baseRadius,
        );
        return {
          action: { type: 'RESOLVE_PUSH', pushModelId: tm.id, newPos },
          reasoning: `IA repousse ${target.name} hors de ${nearObj.label}.`,
        };
      }
    }
    return { action: { type: 'RESOLVE_PUSH', skip: true } };
  }

  // Fallback check to ensure AI never hangs on unexpected phase
  if (state.phase === 'DEPLOYMENT') {
    const fallbackUnit = state.units.find((u) => u.owner === ai && !u.deployed);
    if (fallbackUnit) {
      const bounds = getDeploymentBounds(ai, fallbackUnit.models[0].baseRadius, false);
      const pos = computeSquadFormation(
        { x: BOARD_SIZE / 2, y: ai === 'p2' ? 6 : 42 },
        fallbackUnit.startingSize,
        fallbackUnit.models[0].baseRadius,
        state,
        fallbackUnit.id,
        bounds,
      );
      return { action: { type: 'DEPLOY_UNIT', unitId: fallbackUnit.id, positions: pos } };
    }
  }

  return null;
}
