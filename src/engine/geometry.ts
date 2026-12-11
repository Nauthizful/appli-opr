import {
  getAliveModels,
  unitHasMajorityRule,
  unitHasRule,
} from './ruleHelpers';
import type {
  GameState,
  ModelState,
  TerrainPiece,
  UnitActionKind,
  UnitState,
  Vec2,
} from './types';

export const BOARD_SIZE = 48;

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function edgeDist(a: Vec2 & { baseRadius?: number }, b: Vec2 & { baseRadius?: number }): number {
  return dist(a, b) - (a.baseRadius ?? 0) - (b.baseRadius ?? 0);
}

export function clampToBoard(pos: Vec2, radius: number): Vec2 {
  return {
    x: Math.max(radius, Math.min(BOARD_SIZE - radius, pos.x)),
    y: Math.max(radius, Math.min(BOARD_SIZE - radius, pos.y)),
  };
}

export function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function orientation(p: Vec2, q: Vec2, r: Vec2): number {
  const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  if (Math.abs(val) < 1e-9) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(p: Vec2, q: Vec2, r: Vec2): boolean {
  return (
    q.x <= Math.max(p.x, r.x) + 1e-9 &&
    q.x >= Math.min(p.x, r.x) - 1e-9 &&
    q.y <= Math.max(p.y, r.y) + 1e-9 &&
    q.y >= Math.min(p.y, r.y) - 1e-9
  );
}

export function segmentIntersectsSegment(p1: Vec2, q1: Vec2, p2: Vec2, q2: Vec2): boolean {
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}

export function segmentIntersectsPolygon(a: Vec2, b: Vec2, poly: Vec2[]): boolean {
  if (pointInPolygon(a, poly) || pointInPolygon(b, poly)) return true;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (pointInPolygon(mid, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i];
    const d = poly[(i + 1) % poly.length];
    if (segmentIntersectsSegment(a, b, c, d)) return true;
  }
  return false;
}

export function distancePointToSegment(p: Vec2, a: Vec2, b: Vec2): { distance: number; t: number; closest: Vec2 } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    return { distance: dist(p, a), t: 0, closest: { x: a.x, y: a.y } };
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const closest = { x: a.x + t * dx, y: a.y + t * dy };
  return { distance: dist(p, closest), t, closest };
}

export function circleIntersectsPolygon(center: Vec2, radius: number, poly: Vec2[]): boolean {
  if (pointInPolygon(center, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (distancePointToSegment(center, a, b).distance <= radius) return true;
  }
  return false;
}

/**
 * 2D center-to-center raycast Line of Sight.
 * Blocked by Sight Blocker terrain polygons and by intervening enemy models (not in targetUnitId),
 * unless ignoreSightBlockers is true (Indirect).
 */
export function hasModelLineOfSight(
  shooterModel: ModelState,
  shooterUnitId: string,
  shooterOwner: UnitState['owner'],
  targetModel: ModelState,
  targetUnitId: string,
  allUnits: UnitState[],
  terrain: TerrainPiece[],
  ignoreSightBlockers = false,
): boolean {
  if (ignoreSightBlockers) return true;

  for (const piece of terrain) {
    if (piece.type !== 'sight_blocker') continue;
    // Allow shooting out of or into a sight blocker only if segment doesn't cross wall?
    // Standard rule: center-to-center ray intersecting any sight_blocker polygon blocks LoS.
    if (segmentIntersectsPolygon(shooterModel, targetModel, piece.points)) {
      return false;
    }
  }

  for (const unit of allUnits) {
    if (!unit.deployed || unit.id === shooterUnitId || unit.id === targetUnitId) continue;
    // Core rules: blocked by enemy models (and intervening models outside shooter/target)
    if (unit.owner === shooterOwner) continue;
    for (const m of unit.models) {
      if (!m.alive) continue;
      const proj = distancePointToSegment(m, shooterModel, targetModel);
      if (proj.t > 0.02 && proj.t < 0.98 && proj.distance <= m.baseRadius * 0.9) {
        return false;
      }
    }
  }

  return true;
}

export function unitHasLineOfSightToUnit(
  shooter: UnitState,
  target: UnitState,
  allUnits: UnitState[],
  terrain: TerrainPiece[],
  ignoreSightBlockers = false,
): boolean {
  if (ignoreSightBlockers) return true;
  const sModels = getAliveModels(shooter);
  const tModels = getAliveModels(target);
  for (const sm of sModels) {
    for (const tm of tModels) {
      if (
        hasModelLineOfSight(
          sm,
          shooter.id,
          shooter.owner,
          tm,
          target.id,
          allUnits,
          terrain,
          false,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

export interface CoverEvaluation {
  inCover: boolean;
  fromCoverTerrain: boolean;
  fromSightBlocker: boolean;
}

/**
 * Cover rules (GFF Core Rules v3.6.1):
 * Units with most models fully inside Cover terrain or behind Sight Blockers
 * (or mostly inside/behind for single-model units) get +1 to Defense rolls when blocking shooting.
 */
export function evaluateUnitCover(
  shooter: UnitState,
  target: UnitState,
  allUnits: UnitState[],
  terrain: TerrainPiece[],
  ignoreSightBlockerCover = false,
): CoverEvaluation {
  const sModels = getAliveModels(shooter);
  const tModels = getAliveModels(target);
  if (sModels.length === 0 || tModels.length === 0) {
    return { inCover: false, fromCoverTerrain: false, fromSightBlocker: false };
  }

  const coverPolys = terrain.filter((t) => t.type === 'cover');
  const sightPolys = terrain.filter((t) => t.type === 'sight_blocker');

  let coverTerrainCount = 0;
  let sightBlockerCount = 0;
  let anyCoverCount = 0;

  for (const tm of tModels) {
    const inCoverTerrain = coverPolys.some((p) => pointInPolygon(tm, p.points));

    // Behind sight blocker relative to closest shooter with LoS (or closest shooter)
    let behindSightBlocker = false;
    if (!ignoreSightBlockerCover && sightPolys.length > 0) {
      let refShooter = sModels[0];
      let bestD = Infinity;
      for (const sm of sModels) {
        const d = dist(sm, tm);
        const hasLos = hasModelLineOfSight(
          sm,
          shooter.id,
          shooter.owner,
          tm,
          target.id,
          allUnits,
          terrain,
          false,
        );
        if (hasLos && d < bestD) {
          bestD = d;
          refShooter = sm;
        }
      }
      if (!Number.isFinite(bestD)) {
        for (const sm of sModels) {
          const d = dist(sm, tm);
          if (d < bestD) {
            bestD = d;
            refShooter = sm;
          }
        }
      }

      const dx = tm.x - refShooter.x;
      const dy = tm.y - refShooter.y;
      const len = Math.hypot(dx, dy) || 1;
      const px = -dy / len;
      const py = dx / len;
      const edgeA = { x: tm.x + px * tm.baseRadius * 0.9, y: tm.y + py * tm.baseRadius * 0.9 };
      const edgeB = { x: tm.x - px * tm.baseRadius * 0.9, y: tm.y - py * tm.baseRadius * 0.9 };

      for (const sb of sightPolys) {
        const hitA = segmentIntersectsPolygon(refShooter, edgeA, sb.points);
        const hitB = segmentIntersectsPolygon(refShooter, edgeB, sb.points);
        if (hitA || hitB) {
          behindSightBlocker = true;
          break;
        }
        // Also check if target is hugging a sight blocker edge on the shooter's side (within 1.0")
        for (let i = 0; i < sb.points.length; i++) {
          const a = sb.points[i];
          const b = sb.points[(i + 1) % sb.points.length];
          const seg = distancePointToSegment(tm, a, b);
          if (seg.distance <= tm.baseRadius + 1.0) {
            const toSegX = seg.closest.x - tm.x;
            const toSegY = seg.closest.y - tm.y;
            const toShooterX = refShooter.x - tm.x;
            const toShooterY = refShooter.y - tm.y;
            if (toSegX * toShooterX + toSegY * toShooterY > 0) {
              behindSightBlocker = true;
              break;
            }
          }
        }
        if (behindSightBlocker) break;
      }
    }

    if (inCoverTerrain) coverTerrainCount++;
    if (behindSightBlocker) sightBlockerCount++;
    if (inCoverTerrain || behindSightBlocker) anyCoverCount++;
  }

  const threshold = tModels.length / 2;
  return {
    inCover: anyCoverCount > threshold,
    fromCoverTerrain: coverTerrainCount > threshold,
    fromSightBlocker: sightBlockerCount > threshold,
  };
}

export function pathTouchesDifficultTerrain(
  fromPositions: Vec2[],
  toPositions: Vec2[],
  radii: number[],
  terrain: TerrainPiece[],
): boolean {
  const difficultPolys = terrain.filter((t) => t.type === 'difficult');
  if (difficultPolys.length === 0) return false;
  for (let i = 0; i < toPositions.length; i++) {
    const a = fromPositions[i] ?? toPositions[i];
    const b = toPositions[i];
    const r = radii[i] ?? 0.5;
    for (const poly of difficultPolys) {
      if (
        circleIntersectsPolygon(a, r * 0.5, poly.points) ||
        circleIntersectsPolygon(b, r * 0.5, poly.points) ||
        segmentIntersectsPolygon(a, b, poly.points)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function getUnitMaxMove(
  unit: UnitState,
  action: UnitActionKind,
  state?: Pick<GameState, 'units' | 'auraGrants' | 'terrain'>,
  proposedPositions?: Vec2[],
): { maxMove: number; slowedByDifficult: boolean } {
  if (action === 'hold' || unitHasRule(unit, 'Immobile', state)) {
    return { maxMove: 0, slowedByDifficult: false };
  }

  const fast = unitHasMajorityRule(unit, 'Fast', state);
  const slow = unitHasMajorityRule(unit, 'Slow', state);
  const rapidRush = unitHasMajorityRule(unit, 'Rapid Rush', state);
  const rapidCharge = unitHasMajorityRule(unit, 'Rapid Charge', state);
  const strider = unitHasMajorityRule(unit, 'Strider', state);
  const flying = unitHasMajorityRule(unit, 'Flying', state);

  let base = 0;
  if (action === 'advance') {
    base = 6 + (fast ? 2 : 0) - (slow ? 2 : 0);
  } else if (action === 'rush') {
    base = 12 + (fast ? 4 : 0) - (slow ? 4 : 0) + (rapidRush ? 6 : 0);
  } else if (action === 'charge') {
    base = 12 + (fast ? 4 : 0) - (slow ? 4 : 0) + (rapidCharge ? 4 : 0);
  }
  base = Math.max(0, base);

  let slowedByDifficult = false;
  if (!strider && !flying) {
    if (unit.buffFlags.difficultTerrainOnce) {
      slowedByDifficult = true;
    } else if (state && proposedPositions) {
      const alive = getAliveModels(unit);
      const froms = alive.map((m) => ({ x: m.x, y: m.y }));
      const radii = alive.map((m) => m.baseRadius);
      if (pathTouchesDifficultTerrain(froms, proposedPositions, radii, state.terrain)) {
        slowedByDifficult = true;
      }
    }
  }

  if (slowedByDifficult && base > 6) {
    return { maxMove: 6, slowedByDifficult: true };
  }
  return { maxMove: base, slowedByDifficult };
}

/**
 * Squad Coherency (Core Rules v3.6.1):
 * Unit members must stay within 1" of at least one other member, and within 6" of all other members.
 */
export function validateCoherency(positions: Vec2[], radii: number[]): { valid: boolean; reason?: string } {
  if (positions.length <= 1) return { valid: true };
  for (let i = 0; i < positions.length; i++) {
    let hasNeighborWithin1 = false;
    for (let j = 0; j < positions.length; j++) {
      if (i === j) continue;
      const dEdge = dist(positions[i], positions[j]) - radii[i] - radii[j];
      if (dEdge < -0.02) {
        return { valid: false, reason: 'Les figurines de l’escouade se chevauchent.' };
      }
      if (dEdge <= 1.05) {
        hasNeighborWithin1 = true;
      }
      if (dEdge > 6.05) {
        return { valid: false, reason: 'Cohésion dépassée : toutes les figurines doivent rester à 6" max les unes des autres.' };
      }
    }
    if (!hasNeighborWithin1) {
      return { valid: false, reason: 'Cohésion rompue : chaque figurine doit rester à 1" d’au moins un équipier.' };
    }
  }
  return { valid: true };
}

export interface PlacementValidationOptions {
  maxMove?: number;
  isCharge?: boolean;
  chargeTargetId?: string;
  ignoreOverlapWithFlying?: boolean;
  bounds?: { minX: number; maxX: number; minY: number; maxY: number };
}

export function validateUnitPlacement(
  unit: UnitState,
  positions: Vec2[],
  state: GameState,
  opts: PlacementValidationOptions = {},
): { valid: boolean; reason?: string } {
  const alive = getAliveModels(unit);
  if (positions.length !== alive.length) {
    return { valid: false, reason: 'Nombre de positions invalide pour cette unité.' };
  }
  const radii = alive.map((m) => m.baseRadius);
  const flying = unitHasMajorityRule(unit, 'Flying', state);

  for (let i = 0; i < positions.length; i++) {
    const pos = positions[i];
    const r = radii[i];
    if (
      pos.x < r - 0.01 ||
      pos.x > BOARD_SIZE - r + 0.01 ||
      pos.y < r - 0.01 ||
      pos.y > BOARD_SIZE - r + 0.01
    ) {
      return { valid: false, reason: 'Une figurine sort de la table 48"×48".' };
    }

    if (opts.bounds) {
      if (
        pos.x < opts.bounds.minX - 0.01 ||
        pos.x > opts.bounds.maxX + 0.01 ||
        pos.y < opts.bounds.minY - 0.01 ||
        pos.y > opts.bounds.maxY + 0.01
      ) {
        return { valid: false, reason: 'Position hors de la zone autorisée.' };
      }
    }

    if (opts.maxMove !== undefined) {
      const moved = dist(alive[i], pos);
      if (moved > opts.maxMove + 0.08) {
        return {
          valid: false,
          reason: `Déplacement trop grand (${moved.toFixed(1)}" > ${opts.maxMove}" max).`,
        };
      }
    }

    // Check against other units
    for (const other of state.units) {
      if (other.id === unit.id || !other.deployed) continue;
      for (const om of other.models) {
        if (!om.alive) continue;
        const dEdge = dist(pos, om) - r - om.baseRadius;
        if (dEdge < -0.02) {
          return { valid: false, reason: `Chevauchement avec ${other.name}.` };
        }
        if (other.owner !== unit.owner) {
          const minEnemySep = opts.isCharge && other.id === opts.chargeTargetId ? 0 : 1.0;
          if (dEdge < minEnemySep - 0.03) {
            return {
              valid: false,
              reason: `Doit rester à plus de 1" des unités ennemies (${other.name}).`,
            };
          }
        } else if (!flying) {
          // Friendly models can't overlap (already checked above)
        }
      }
    }
  }

  return validateCoherency(positions, radii);
}

/**
 * Generates clean triangle / line positions around a center point for multi-model squads.
 */
export function computeSquadFormation(
  center: Vec2,
  count: number,
  baseRadius: number,
  state: GameState,
  ignoreUnitId: string,
  bounds?: { minX: number; maxX: number; minY: number; maxY: number },
): Vec2[] {
  const clampWithBounds = (pt: Vec2): Vec2 => {
    const minX = Math.max(baseRadius, bounds?.minX ?? baseRadius);
    const maxX = Math.min(BOARD_SIZE - baseRadius, bounds?.maxX ?? BOARD_SIZE - baseRadius);
    const minY = Math.max(baseRadius, bounds?.minY ?? baseRadius);
    const maxY = Math.min(BOARD_SIZE - baseRadius, bounds?.maxY ?? BOARD_SIZE - baseRadius);
    return {
      x: Math.max(minX, Math.min(maxX, pt.x)),
      y: Math.max(minY, Math.min(maxY, pt.y)),
    };
  };

  if (count <= 1) {
    return [clampWithBounds(center)];
  }

  const spacing = baseRadius * 2 + 0.35; // ~1.35" center-to-center => 0.35" edge-to-edge (< 1")
  const offsets: Vec2[] =
    count === 2
      ? [
          { x: -spacing / 2, y: 0 },
          { x: spacing / 2, y: 0 },
        ]
      : count === 3
        ? [
            { x: 0, y: -spacing * 0.5 },
            { x: -spacing * 0.55, y: spacing * 0.45 },
            { x: spacing * 0.55, y: spacing * 0.45 },
          ]
        : Array.from({ length: count }, (_, idx) => {
            const angle = (idx / count) * Math.PI * 2;
            return { x: Math.cos(angle) * spacing, y: Math.sin(angle) * spacing };
          });

  const c = clampWithBounds(center);
  const raw = offsets.map((o) => clampWithBounds({ x: c.x + o.x, y: c.y + o.y }));

  // Nudge away from nearby models if overlapping
  for (let iter = 0; iter < 6; iter++) {
    for (let i = 0; i < raw.length; i++) {
      for (const u of state.units) {
        if (u.id === ignoreUnitId || !u.deployed) continue;
        for (const m of u.models) {
          if (!m.alive) continue;
          const minD = baseRadius + m.baseRadius + (u.owner === state.units.find((x) => x.id === ignoreUnitId)?.owner ? 0.08 : 1.08);
          const d = dist(raw[i], m);
          if (d < minD) {
            const ang = d > 1e-4 ? Math.atan2(raw[i].y - m.y, raw[i].x - m.x) : (i * 2.1);
            raw[i] = clampWithBounds({
              x: m.x + Math.cos(ang) * minD,
              y: m.y + Math.sin(ang) * minD,
            });
          }
        }
      }
    }
  }
  return raw;
}

/**
 * Checks if at least one model in charger is within charge distance of target unit,
 * accounting for Difficult Terrain along the charge path.
 */
export function canUnitChargeTarget(
  charger: UnitState,
  target: UnitState,
  state: GameState,
): { possible: boolean; chargeDist: number; minDistance: number; slowedByDifficult: boolean } {
  if (unitHasRule(charger, 'Immobile', state)) {
    return { possible: false, chargeDist: 0, minDistance: Infinity, slowedByDifficult: false };
  }
  const cModels = getAliveModels(charger);
  const tModels = getAliveModels(target);
  if (cModels.length === 0 || tModels.length === 0) {
    return { possible: false, chargeDist: 0, minDistance: Infinity, slowedByDifficult: false };
  }

  let bestCm = cModels[0];
  let bestTm = tModels[0];
  let minEdge = Infinity;
  for (const cm of cModels) {
    for (const tm of tModels) {
      const d = edgeDist(cm, tm);
      if (d < minEdge) {
        minEdge = d;
        bestCm = cm;
        bestTm = tm;
      }
    }
  }

  const strider = unitHasMajorityRule(charger, 'Strider', state);
  const flying = unitHasMajorityRule(charger, 'Flying', state);
  const touchesDiff =
    !strider &&
    !flying &&
    (charger.buffFlags.difficultTerrainOnce ||
      pathTouchesDifficultTerrain(
        [bestCm],
        [bestTm],
        [bestCm.baseRadius],
        state.terrain,
      ));

  const baseInfo = getUnitMaxMove(charger, 'charge', state);
  const effectiveMax = touchesDiff ? Math.min(baseInfo.maxMove, 6) : baseInfo.maxMove;

  return {
    possible: minEdge <= effectiveMax + 0.08,
    chargeDist: effectiveMax,
    minDistance: Math.max(0, minEdge),
    slowedByDifficult: touchesDiff,
  };
}

/**
 * Computes valid charge positions into base contact (or as close as possible within charge range)
 * plus defender up to 3" pile-in positions.
 */
export function computeChargeAndPileInPositions(
  charger: UnitState,
  defender: UnitState,
  state: GameState,
): { chargerPositions: Vec2[]; defenderPositions: Vec2[]; chargeDist: number } {
  const cModels = getAliveModels(charger);
  const tModels = getAliveModels(defender);
  const chargeInfo = canUnitChargeTarget(charger, defender, state);
  const maxMove = chargeInfo.chargeDist;

  // Move each charging model toward its closest defender model up to maxMove, stopping at base contact
  const chargerPositions: Vec2[] = cModels.map((cm) => {
    let target = tModels[0];
    let bestD = Infinity;
    for (const tm of tModels) {
      const d = edgeDist(cm, tm);
      if (d < bestD) {
        bestD = d;
        target = tm;
      }
    }
    const desiredCenterDist = cm.baseRadius + target.baseRadius + 0.02;
    const currentCenterDist = dist(cm, target);
    const neededMove = Math.max(0, currentCenterDist - desiredCenterDist);
    const moveLen = Math.min(maxMove, neededMove);
    if (moveLen <= 0.01) return { x: cm.x, y: cm.y };
    const angle = Math.atan2(target.y - cm.y, target.x - cm.x);
    return clampToBoard(
      { x: cm.x + Math.cos(angle) * moveLen, y: cm.y + Math.sin(angle) * moveLen },
      cm.baseRadius,
    );
  });

  // Resolve overlaps among charging models and with non-target units
  resolveLocalOverlaps(chargerPositions, cModels.map((m) => m.baseRadius), charger, state, chargerPositions.map((_, idx) => cModels[idx]), maxMove);

  // Pull trailing squad members into 1"/6" coherency with lead charger if needed
  if (chargerPositions.length > 1) {
    const radii = cModels.map((m) => m.baseRadius);
    if (!validateCoherency(chargerPositions, radii).valid) {
      const anchor = chargerPositions[0];
      for (let i = 1; i < chargerPositions.length; i++) {
        const d = dist(chargerPositions[i], anchor) - radii[i] - radii[0];
        if (d > 1.0) {
          const ang = Math.atan2(anchor.y - chargerPositions[i].y, anchor.x - chargerPositions[i].x);
          const step = Math.min(
            Math.max(0, maxMove - dist(cModels[i], chargerPositions[i])),
            d - 0.5,
          );
          if (step > 0) {
            chargerPositions[i] = clampToBoard(
              {
                x: chargerPositions[i].x + Math.cos(ang) * step,
                y: chargerPositions[i].y + Math.sin(ang) * step,
              },
              radii[i],
            );
          }
        }
      }
    }
  }

  // Defender pile-in: up to 3" toward closest charging model (unless Immobile)
  const defenderImmobile = unitHasRule(defender, 'Immobile', state);
  const defenderPositions: Vec2[] = tModels.map((tm) => {
    if (defenderImmobile) return { x: tm.x, y: tm.y };
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < chargerPositions.length; i++) {
      const d = dist(tm, chargerPositions[i]) - tm.baseRadius - cModels[i].baseRadius;
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestD <= 0.05) return { x: tm.x, y: tm.y };
    const moveLen = Math.min(3.0, Math.max(0, bestD - 0.02));
    const ang = Math.atan2(chargerPositions[bestIdx].y - tm.y, chargerPositions[bestIdx].x - tm.x);
    return clampToBoard(
      { x: tm.x + Math.cos(ang) * moveLen, y: tm.y + Math.sin(ang) * moveLen },
      tm.baseRadius,
    );
  });

  resolveLocalOverlaps(
    defenderPositions,
    tModels.map((m) => m.baseRadius),
    defender,
    state,
    tModels,
    3.0,
    charger.id,
    chargerPositions,
    cModels.map((m) => m.baseRadius),
  );

  return { chargerPositions, defenderPositions, chargeDist: maxMove };
}

function resolveLocalOverlaps(
  positions: Vec2[],
  radii: number[],
  unit: UnitState,
  state: GameState,
  origins: Vec2[],
  maxDist: number,
  overrideUnitId?: string,
  overridePositions?: Vec2[],
  overrideRadii?: number[],
): void {
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < positions.length; i++) {
      // Self squadmates
      for (let j = i + 1; j < positions.length; j++) {
        const minD = radii[i] + radii[j] + 0.04;
        const d = dist(positions[i], positions[j]);
        if (d < minD) {
          const ang = d > 1e-4 ? Math.atan2(positions[j].y - positions[i].y, positions[j].x - positions[i].x) : (pass * 0.7 + j);
          const push = (minD - d) / 2 + 0.02;
          positions[j] = clampToBoard(
            { x: positions[j].x + Math.cos(ang) * push, y: positions[j].y + Math.sin(ang) * push },
            radii[j],
          );
          positions[i] = clampToBoard(
            { x: positions[i].x - Math.cos(ang) * push, y: positions[i].y - Math.sin(ang) * push },
            radii[i],
          );
        }
      }

      // Other models on board
      for (const other of state.units) {
        if (other.id === unit.id || !other.deployed) continue;
        const targets =
          overrideUnitId && other.id === overrideUnitId && overridePositions && overrideRadii
            ? overridePositions.map((p, idx) => ({ x: p.x, y: p.y, baseRadius: overrideRadii[idx] }))
            : getAliveModels(other);
        for (const om of targets) {
          const minD = radii[i] + om.baseRadius + 0.02;
          const d = dist(positions[i], om);
          if (d < minD) {
            const ang = d > 1e-4 ? Math.atan2(positions[i].y - om.y, positions[i].x - om.x) : (i + 1.1);
            positions[i] = clampToBoard(
              { x: om.x + Math.cos(ang) * minD, y: om.y + Math.sin(ang) * minD },
              radii[i],
            );
          }
        }
      }

      // Clamp within maxDist from origin
      const moved = dist(origins[i], positions[i]);
      if (moved > maxDist) {
        const ang = Math.atan2(positions[i].y - origins[i].y, positions[i].x - origins[i].x);
        positions[i] = clampToBoard(
          { x: origins[i].x + Math.cos(ang) * maxDist, y: origins[i].y + Math.sin(ang) * maxDist },
          radii[i],
        );
      }
    }
  }
}

/**
 * After melee where neither unit was destroyed, chargers must move back and separate by 1" (if possible).
 */
export function computeMeleeSeparation(
  charger: UnitState,
  defender: UnitState,
  state: GameState,
): Vec2[] {
  const cModels = getAliveModels(charger);
  const dModels = getAliveModels(defender);
  if (cModels.length === 0 || dModels.length === 0) {
    return cModels.map((m) => ({ x: m.x, y: m.y }));
  }

  // Average vector away from defender centroid
  const cCent = cModels.reduce((acc, m) => ({ x: acc.x + m.x / cModels.length, y: acc.y + m.y / cModels.length }), { x: 0, y: 0 });
  const dCent = dModels.reduce((acc, m) => ({ x: acc.x + m.x / dModels.length, y: acc.y + m.y / dModels.length }), { x: 0, y: 0 });
  const baseAngle = Math.atan2(cCent.y - dCent.y, cCent.x - dCent.x);

  const positions = cModels.map((m) => ({ x: m.x, y: m.y }));
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < positions.length; i++) {
      for (const dm of dModels) {
        const minCenter = cModels[i].baseRadius + dm.baseRadius + 1.05;
        const d = dist(positions[i], dm);
        if (d < minCenter) {
          const ang = d > 1e-4 ? Math.atan2(positions[i].y - dm.y, positions[i].x - dm.x) : baseAngle;
          positions[i] = clampToBoard(
            { x: dm.x + Math.cos(ang) * minCenter, y: dm.y + Math.sin(ang) * minCenter },
            cModels[i].baseRadius,
          );
        }
      }
    }
  }

  // Ensure no overlap with self or third parties
  resolveLocalOverlaps(positions, cModels.map((m) => m.baseRadius), charger, state, positions, 4.0);
  return positions;
}

export function getUnitCenter(unit: UnitState): Vec2 {
  const alive = getAliveModels(unit);
  if (alive.length === 0) return { x: 0, y: 0 };
  return {
    x: alive.reduce((s, m) => s + m.x, 0) / alive.length,
    y: alive.reduce((s, m) => s + m.y, 0) / alive.length,
  };
}

export function getUnitDistance(a: UnitState, b: UnitState): number {
  const ma = getAliveModels(a);
  const mb = getAliveModels(b);
  let minD = Infinity;
  for (const x of ma) {
    for (const y of mb) {
      const d = Math.max(0, edgeDist(x, y));
      if (d < minD) minD = d;
    }
  }
  return minD;
}
