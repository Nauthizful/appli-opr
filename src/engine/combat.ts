import {
  edgeDist,
  evaluateUnitCover,
  hasModelLineOfSight,
} from './geometry';
import { rollD6, rollND6 } from './rng';
import {
  getAliveModels,
  getRuleValue,
  getWeaponDisplayAp,
  hasRule,
  isHeroUnit,
  isUnitHalfOrLess,
  unitHasMajorityRule,
  unitHasRule,
} from './ruleHelpers';
import type {
  DiceRollRecord,
  GameState,
  ModelState,
  SpecialRule,
  UnitState,
  Vec2,
  Weapon,
} from './types';

export interface AttackModeContext {
  mode: 'shooting' | 'melee' | 'spell';
  isCharge?: boolean;
  isHold?: boolean;
  fromSpell?: boolean;
}

export interface AttackResolutionSummary {
  woundsDealt: number;
  scourgeBonusWounds: number;
  modelsKilled: number;
  unitDestroyed: boolean;
  hitUnits: string[];
  details: string[];
  diceRecords: DiceRollRecord[];
  blastCenter?: Vec2;
}

/**
 * Picks the best (lowest target) wound-ignore roll (Plaguebound, Regeneration, Spell Resistance, etc.).
 */
function getBestWoundIgnoreRoll(
  target: UnitState,
  state: GameState,
  ignoresRegen: boolean,
  fromSpell: boolean,
): { targetRoll: number | null; label: string } {
  const candidates: { target: number; label: string }[] = [];

  if (unitHasMajorityRule(target, 'Spell Resistance', state)) {
    candidates.push({
      target: fromSpell ? 2 : 6,
      label: fromSpell ? 'Spell Resistance (2+)' : 'Spell Resistance (6+)',
    });
  }
  if (!ignoresRegen && unitHasMajorityRule(target, 'Regeneration', state)) {
    candidates.push({ target: 5, label: 'Regeneration (5+)' });
  }
  if (unitHasMajorityRule(target, 'Plaguebound', state)) {
    const enhanced = unitHasMajorityRule(target, 'Enhanced Plaguebound', state);
    candidates.push({
      target: enhanced ? 5 : 6,
      label: enhanced ? 'Enhanced Plaguebound (5+)' : 'Plaguebound (6+)',
    });
  }
  if (unitHasMajorityRule(target, 'Protected', state)) {
    const enhanced = unitHasMajorityRule(target, 'Enhanced Protected', state);
    candidates.push({
      target: enhanced ? 5 : 6,
      label: enhanced ? 'Enhanced Protected (5+)' : 'Protected (6+)',
    });
  }

  if (candidates.length === 0) return { targetRoll: null, label: '' };
  candidates.sort((a, b) => a.target - b.target);
  return { targetRoll: candidates[0].target, label: candidates[0].label };
}

/**
 * Allocates wounds following GFF Groups & Wounds + Deadly(X).
 * Returns { appliedWounds, kills, nextRngState, woundIgnoreRecord }.
 */
export function applyWoundsToUnit(
  target: UnitState,
  rawWoundCount: number,
  deadlyValue: number,
  state: GameState,
  rngState: number,
  ignoresRegen: boolean,
  fromSpell: boolean,
  consumeEnhancedPlaguebound = true,
): {
  appliedWounds: number;
  kills: number;
  nextRngState: number;
  woundIgnoreRecord?: DiceRollRecord;
  killedPositions: Vec2[];
} {
  let rng = rngState;
  const killedPositions: Vec2[] = [];

  if (rawWoundCount <= 0) {
    return { appliedWounds: 0, kills: 0, nextRngState: rng, killedPositions };
  }

  // First multiply Deadly(X) or apply normal wounds
  // Note: Core Rules v3.6.1: "Deadly(X): Assign each wound to one model, and multiply it by X.
  // Hits from Deadly must be resolved first, and these wounds don't carry over to other models if the original target is killed."
  // Wait: wound-ignore saves (Regeneration / Plaguebound):
  // Core rules: "When a unit where most models have this rule takes wounds, roll one die for each."
  // For Deadly(X), each unsaved hit causes X wounds, then Regeneration/Plaguebound rolls 1 die per wound on that model.
  const { targetRoll, label } = getBestWoundIgnoreRoll(target, state, ignoresRegen, fromSpell);
  if (consumeEnhancedPlaguebound && target.buffFlags.enhancedPlagueboundOnce) {
    target.buffFlags.enhancedPlagueboundOnce = false;
  }

  let appliedWounds = 0;
  let kills = 0;
  const allIgnoreRolls: number[] = [];

  const getMostWoundedAlive = (): ModelState | undefined => {
    const alive = getAliveModels(target);
    if (alive.length === 0) return undefined;
    return [...alive].sort((a, b) => b.wounds - a.wounds || a.index - b.index)[0];
  };

  if (deadlyValue > 1) {
    for (let w = 0; w < rawWoundCount; w++) {
      const m = getMostWoundedAlive();
      if (!m) break;
      let multWounds = deadlyValue;
      if (targetRoll !== null) {
        const [rolls, next] = rollND6(rng, multWounds);
        rng = next;
        allIgnoreRolls.push(...rolls);
        multWounds = rolls.filter((r) => r < targetRoll).length;
      }
      const remainingHp = Math.max(0, m.tough - m.wounds);
      const actual = Math.min(remainingHp, multWounds);
      m.wounds += actual;
      appliedWounds += actual;
      if (m.wounds >= m.tough) {
        m.alive = false;
        kills++;
        killedPositions.push({ x: m.x, y: m.y });
      }
    }
  } else {
    let woundsRemaining = rawWoundCount;
    if (targetRoll !== null) {
      const [rolls, next] = rollND6(rng, woundsRemaining);
      rng = next;
      allIgnoreRolls.push(...rolls);
      woundsRemaining = rolls.filter((r) => r < targetRoll).length;
    }

    while (woundsRemaining > 0) {
      const m = getMostWoundedAlive();
      if (!m) break;
      const needed = Math.max(1, m.tough - m.wounds);
      const put = Math.min(needed, woundsRemaining);
      m.wounds += put;
      woundsRemaining -= put;
      appliedWounds += put;
      if (m.wounds >= m.tough) {
        m.alive = false;
        kills++;
        killedPositions.push({ x: m.x, y: m.y });
      }
    }
  }

  const woundIgnoreRecord =
    targetRoll !== null && allIgnoreRolls.length > 0
      ? { label, rolls: allIgnoreRolls, target: targetRoll }
      : undefined;

  return {
    appliedWounds,
    kills,
    nextRngState: rng,
    woundIgnoreRecord,
    killedPositions,
  };
}

/**
 * Resolves a set of direct hits (e.g. from Spells or Impact(X)) against a target unit.
 */
export function resolveDirectHits(
  attacker: UnitState | null,
  target: UnitState,
  hitsCount: number,
  extraRules: SpecialRule[],
  state: GameState,
  rngState: number,
  fromSpell = false,
): {
  woundsDealt: number;
  scourgeBonus: number;
  kills: number;
  nextRngState: number;
  details: string[];
  diceRecords: DiceRollRecord[];
} {
  let rng = rngState;
  const details: string[] = [];
  const diceRecords: DiceRollRecord[] = [];

  if (hitsCount <= 0 || getAliveModels(target).length === 0) {
    return { woundsDealt: 0, scourgeBonus: 0, kills: 0, nextRngState: rng, details, diceRecords };
  }

  const ap = getRuleValue(extraRules, 'AP') ?? 0;
  const hasBane = hasRule(extraRules, 'Bane');
  const hasDecimate = hasRule(extraRules, 'Decimate');
  const hasFragment = hasRule(extraRules, 'Fragment');
  const hasShred = hasRule(extraRules, 'Shred');
  const hasScourge = hasRule(extraRules, 'Scourge');
  const hasUnstoppable = hasRule(extraRules, 'Unstoppable');
  const deadly = getRuleValue(extraRules, 'Deadly') ?? 1;

  const piercingTargetBonus = !fromSpell && target.piercingTargetTokens > 0 ? 1 : 0;
  const totalAp = ap + piercingTargetBonus;

  let defTarget = Math.max(2, Math.min(6, target.defense + totalAp));
  if (
    !fromSpell &&
    unitHasMajorityRule(target, 'Versatile Defense', state) &&
    !target.movedThisRound &&
    !target.activated
  ) {
    defTarget = Math.max(2, defTarget - 1);
    details.push(`${target.name} utilise Versatile Defense (+1 Défense).`);
  }

  let [defRolls, nextRng] = rollND6(rng, hitsCount);
  rng = nextRng;

  const rerolled: number[] = [];
  const mustRerollSix = hasBane || (hasDecimate && !isUnitHalfOrLess(target));
  const mustRerollFrag = hasFragment && target.defense >= 4 && target.defense <= 6;

  if (mustRerollSix || mustRerollFrag) {
    defRolls = defRolls.map((r) => {
      const shouldReroll =
        (mustRerollSix && r === 6) ||
        (mustRerollFrag && r >= 4 && r <= 6 && r >= defTarget);
      if (shouldReroll) {
        const [nr, nRng] = rollD6(rng);
        rng = nRng;
        rerolled.push(nr);
        return nr;
      }
      return r;
    });
  }

  diceRecords.push({
    label: `Défense ${target.name} (${defTarget}+${totalAp > 0 ? `, AP(${totalAp})` : ''})`,
    rolls: defRolls,
    target: defTarget,
    rerolled: rerolled.length > 0 ? rerolled : undefined,
  });

  let failedCount = defRolls.filter((r) => r < defTarget || r === 1).length;
  const onesCount = defRolls.filter((r) => r === 1).length;
  if (hasShred && onesCount > 0) {
    failedCount += onesCount;
    details.push(`Shred déclenché : +${onesCount} blessure(s) supplémentaire(s).`);
  }
  const scourgeBonus = hasScourge ? onesCount * 2 : 0;

  const ignoresRegen = hasBane || hasUnstoppable;
  const alloc = applyWoundsToUnit(
    target,
    failedCount,
    deadly,
    state,
    rng,
    ignoresRegen,
    fromSpell,
  );
  rng = alloc.nextRngState;
  if (alloc.woundIgnoreRecord) {
    diceRecords.push(alloc.woundIgnoreRecord);
  }

  if (attacker && alloc.kills > 0) {
    details.push(`${alloc.kills} figurine(s) de ${target.name} éliminée(s).`);
  }

  return {
    woundsDealt: alloc.appliedWounds,
    scourgeBonus,
    kills: alloc.kills,
    nextRngState: rng,
    details,
    diceRecords,
  };
}

/**
 * Resolves attacks from a list of model+weapon pairs against a primary target unit.
 * Automatically resolves Deadly weapons first and handles Blast(X) splash to units within 3".
 */
export function resolveWeaponsAttack(
  attacker: UnitState,
  target: UnitState,
  weaponInstances: { model: ModelState; weapon: Weapon }[],
  ctx: AttackModeContext,
  state: GameState,
  rngState: number,
): AttackResolutionSummary {
  let rng = rngState;
  const details: string[] = [];
  const diceRecords: DiceRollRecord[] = [];
  const hitUnitsSet = new Set<string>([target.id]);
  let totalWounds = 0;
  let totalScourge = 0;
  let totalKills = 0;
  let blastCenter: Vec2 | undefined;

  if (weaponInstances.length === 0 || getAliveModels(target).length === 0) {
    return {
      woundsDealt: 0,
      scourgeBonusWounds: 0,
      modelsKilled: 0,
      unitDestroyed: getAliveModels(target).length === 0,
      hitUnits: [],
      details,
      diceRecords,
    };
  }

  // Sort Deadly weapons FIRST per Core Rules v3.6.1
  const sortedWeapons = [...weaponInstances].sort((a, b) => {
    const da = getRuleValue(a.weapon.rules, 'Deadly') ?? 1;
    const db = getRuleValue(b.weapon.rules, 'Deadly') ?? 1;
    return db - da;
  });

  const targetAliveStart = getAliveModels(target);
  const attackerAlive = getAliveModels(attacker);

  // Check distance for Stealth (>9") & Relentless (>9")
  let minTargetDist = Infinity;
  for (const am of attackerAlive) {
    for (const tm of targetAliveStart) {
      const d = Math.max(0, edgeDist(am, tm));
      if (d < minTargetDist) minTargetDist = d;
    }
  }

  // Evaluate target Versatile Defense (choose +1 Def vs -1 Hit depending on attacker quality)
  let targetVersatileMode: 'none' | 'def' | 'hit' = 'none';
  if (
    unitHasMajorityRule(target, 'Versatile Defense', state) &&
    !target.activated &&
    !target.movedThisRound
  ) {
    // Pick -1 hit unless attacker has Unstoppable or Reliable 2+ with worse Defense
    const avgQuality = attacker.quality;
    targetVersatileMode = target.defense <= avgQuality ? 'def' : 'hit';
    details.push(
      `${target.name} active Versatile Defense (${targetVersatileMode === 'def' ? '+1 Défense' : '-1 pour toucher'}).`,
    );
  }

  const targetStealth =
    ctx.mode === 'shooting' &&
    minTargetDist > 9.0 &&
    unitHasMajorityRule(target, 'Stealth', state);

  const attackerDebuffed = Boolean(attacker.buffFlags.precisionDebuffOnce);
  const attackerHasUnpredictableTarget = Boolean(target.buffFlags.unpredictableTargetOnce);
  let unpredictableBonusAp = 0;
  let unpredictableBonusHit = 0;
  if (ctx.mode === 'melee' || attackerHasUnpredictableTarget) {
    if (attacker.unpredictableChoice === 'ap') unpredictableBonusAp = 1;
    else if (attacker.unpredictableChoice === 'hit') unpredictableBonusHit = 1;
  }

  const versatileExpertHit = attacker.versatileExpertChoice === 'hit' ? 1 : 0;
  const versatileExpertAp = attacker.versatileExpertChoice === 'ap' ? 1 : 0;
  const piercingGrowthBonusAp = unitHasRule(attacker, 'Piercing Growth', state)
    ? Math.floor(attacker.piercingGrowthTokens / 2)
    : 0;
  const piercingTargetBonusAp = target.piercingTargetTokens > 0 ? 1 : 0;

  const unitPrecise = unitHasRule(attacker, 'Precise', state);
  const unitImprecise = unitHasRule(attacker, 'Imprecise', state);
  const unitFurious = unitHasRule(attacker, 'Furious', state);
  const unitRelentless = unitHasRule(attacker, 'Relentless', state);
  const unitPredator = unitHasRule(attacker, 'Predator', state);
  const unitThrust = unitHasRule(attacker, 'Thrust', state);
  const unitSurge = unitHasRule(attacker, 'Surge', state);
  const unitUnstoppable = unitHasRule(attacker, 'Unstoppable', state);

  for (const { model, weapon } of sortedWeapons) {
    if (getAliveModels(target).length === 0) break;

    // Mark Limited weapon as used
    if (hasRule(weapon.rules, 'Limited')) {
      weapon.used = true;
      details.push(`${weapon.name} (Limited) utilisé.`);
    }

    const wReliable = hasRule(weapon.rules, 'Reliable');
    const wUnstoppable = unitUnstoppable || hasRule(weapon.rules, 'Unstoppable');
    const wPrecise = unitPrecise || hasRule(weapon.rules, 'Precise');
    const wImprecise = unitImprecise || hasRule(weapon.rules, 'Imprecise');
    const wSurge = unitSurge || hasRule(weapon.rules, 'Surge');
    const wRelentless = unitRelentless || hasRule(weapon.rules, 'Relentless');
    const wFurious = unitFurious || hasRule(weapon.rules, 'Furious');
    const wPredator = unitPredator || hasRule(weapon.rules, 'Predator');
    const wThrust = unitThrust || hasRule(weapon.rules, 'Thrust');
    const wRending = hasRule(weapon.rules, 'Rending');
    const wBane = hasRule(weapon.rules, 'Bane');
    const wDecimate = hasRule(weapon.rules, 'Decimate');
    const wFragment = hasRule(weapon.rules, 'Fragment');
    const wShred = hasRule(weapon.rules, 'Shred');
    const wScourge = hasRule(weapon.rules, 'Scourge');
    const wIgnoresCover = hasRule(weapon.rules, 'Ignores Cover');
    const wIndirect = hasRule(weapon.rules, 'Indirect') && Boolean(ctx.isHold);
    const blastVal = getRuleValue(weapon.rules, 'Blast') ?? 0;
    const deadlyVal = getRuleValue(weapon.rules, 'Deadly') ?? 1;

    // Check shooting model range & LoS if shooting
    if (ctx.mode === 'shooting') {
      const increasedRange = unitHasRule(attacker, 'Increased Shooting Range', state) ? 6 : 0;
      const effRange = weapon.range + increasedRange;
      const canReachAny = getAliveModels(target).some(
        (tm) =>
          Math.max(0, edgeDist(model, tm)) <= effRange + 0.05 &&
          hasModelLineOfSight(
            model,
            attacker.id,
            attacker.owner,
            tm,
            target.id,
            state.units,
            state.terrain,
            wIndirect,
          ),
      );
      if (!canReachAny) continue;
    }

    const fatiguedMelee = ctx.mode === 'melee' && attacker.fatigued;

    // Hit Target calculation
    let baseQ = wReliable ? 2 : attacker.quality;
    let hitMod = 0;
    if (!fatiguedMelee) {
      if (wPrecise) hitMod += 1;
      if (wImprecise) hitMod -= 1;
      hitMod += versatileExpertHit + unpredictableBonusHit;
      if (ctx.mode === 'melee' && ctx.isCharge && wThrust) hitMod += 1;

      if (!wUnstoppable) {
        if (targetStealth) hitMod -= 1;
        if (attackerDebuffed) hitMod -= 1;
        if (targetVersatileMode === 'hit') hitMod -= 1;
      }
    }

    const hitTarget = fatiguedMelee ? 6 : Math.max(2, Math.min(6, baseQ - hitMod));
    const [hitRolls, nextRngAfterHit] = rollND6(rng, weapon.attacks);
    rng = nextRngAfterHit;

    diceRecords.push({
      label: `${weapon.name} (${hitTarget}+${fatiguedMelee ? ' Fatigued' : ''})`,
      rolls: hitRolls,
      target: hitTarget,
    });

    let normalHits = 0;
    let rendingSixHits = 0;
    let natSixCount = 0;

    for (const r of hitRolls) {
      const isSuccess = fatiguedMelee
        ? r === 6
        : r === 6 || (r !== 1 && r >= hitTarget);
      if (isSuccess) {
        if (r === 6 && !fatiguedMelee) {
          natSixCount++;
          if (wRending) rendingSixHits++;
          else normalHits++;
        } else {
          normalHits++;
        }
      }
    }

    // Predator: +1 attack roll per unmodified 6 (not recursive)
    if (!fatiguedMelee && wPredator && natSixCount > 0) {
      const [predRolls, nextRngPred] = rollND6(rng, natSixCount);
      rng = nextRngPred;
      diceRecords.push({
        label: `Predator (${weapon.name})`,
        rolls: predRolls,
        target: hitTarget,
      });
      let predHits = 0;
      for (const pr of predRolls) {
        if (pr === 6 || (pr !== 1 && pr >= hitTarget)) {
          if (pr === 6 && wRending) rendingSixHits++;
          else normalHits++;
          predHits++;
        }
      }
      details.push(`Predator : +${natSixCount} attaque(s), ${predHits} touche(s).`);
    }

    // Extra hits (Surge, Relentless >9", Furious on charge) — do NOT count as nat 6 for special rules
    if (!fatiguedMelee && natSixCount > 0) {
      if (wSurge) {
        normalHits += natSixCount;
        details.push(`Surge (${weapon.name}) : +${natSixCount} touche(s).`);
      }
      if (wRelentless && ctx.mode === 'shooting' && minTargetDist > 9.0) {
        normalHits += natSixCount;
        details.push(`Relentless (${weapon.name}) : +${natSixCount} touche(s).`);
      }
      if (wFurious && ctx.mode === 'melee' && ctx.isCharge) {
        normalHits += natSixCount;
        details.push(`Furious (${weapon.name}) : +${natSixCount} touche(s).`);
      }
    }

    const totalHitsThisWeapon = normalHits + rendingSixHits;
    if (totalHitsThisWeapon === 0) continue;

    // Cover calculation for shooting
    let coverBonus = 0;
    if (ctx.mode === 'shooting' && blastVal === 0 && !wIgnoresCover) {
      const coverEval = evaluateUnitCover(
        attacker,
        target,
        state.units,
        state.terrain,
        wIndirect,
      );
      if (coverEval.inCover) {
        coverBonus = 1;
      }
    }

    // Blast(X) distribution across target and all enemies within 3" of target
    interface HitBucket {
      unit: UnitState;
      normal: number;
      rending: number;
    }

    const buckets: HitBucket[] = [];
    if (blastVal > 0) {
      const tModels = getAliveModels(target);
      if (tModels.length > 0) {
        blastCenter = {
          x: tModels.reduce((s, m) => s + m.x, 0) / tModels.length,
          y: tModels.reduce((s, m) => s + m.y, 0) / tModels.length,
        };
      }
      const splashUnits = state.units.filter((u) => {
        if (!u.deployed || u.owner === attacker.owner || u.id === target.id) return false;
        const um = getAliveModels(u);
        if (um.length === 0) return false;
        return um.some((m1) => tModels.some((m2) => Math.max(0, edgeDist(m1, m2)) <= 3.05));
      });
      const candidateUnits = [target, ...splashUnits];
      const map = new Map<string, HitBucket>();
      for (const cu of candidateUnits) {
        map.set(cu.id, { unit: cu, normal: 0, rending: 0 });
      }

      const distributeBlastHit = (isRending: boolean) => {
        let remaining = blastVal;
        const perUnitThisHit = new Map<string, number>();
        let progress = true;
        while (remaining > 0 && progress) {
          progress = false;
          for (const cu of candidateUnits) {
            if (remaining <= 0) break;
            const cap = getAliveModels(cu).length;
            const already = perUnitThisHit.get(cu.id) ?? 0;
            if (already < cap) {
              perUnitThisHit.set(cu.id, already + 1);
              const b = map.get(cu.id)!;
              if (isRending) b.rending += 1;
              else b.normal += 1;
              remaining--;
              progress = true;
            }
          }
        }
      };

      for (let h = 0; h < normalHits; h++) distributeBlastHit(false);
      for (let h = 0; h < rendingSixHits; h++) distributeBlastHit(true);

      for (const b of map.values()) {
        if (b.normal + b.rending > 0) {
          buckets.push(b);
          hitUnitsSet.add(b.unit.id);
        }
      }
      details.push(
        `Blast(${blastVal}) répartit ${buckets.reduce((s, b) => s + b.normal + b.rending, 0)} touche(s) sur ${buckets.length} unité(s).`,
      );
    } else {
      buckets.push({ unit: target, normal: normalHits, rending: rendingSixHits });
    }

    const baseWeaponAp =
      getWeaponDisplayAp(weapon) +
      versatileExpertAp +
      unpredictableBonusAp +
      piercingGrowthBonusAp +
      piercingTargetBonusAp +
      (ctx.mode === 'melee' && ctx.isCharge && wThrust ? 1 : 0);

    // Resolve Defense for each hit bucket
    for (const bucket of buckets) {
      const defUnit = bucket.unit;
      if (getAliveModels(defUnit).length === 0) continue;

      const resolvePool = (hitCount: number, extraAp: number, poolLabel: string) => {
        if (hitCount <= 0 || getAliveModels(defUnit).length === 0) return;
        const effAp = baseWeaponAp + extraAp;
        const vDefBonus =
          defUnit.id === target.id && targetVersatileMode === 'def'
            ? 1
            : 0;
        const effCover = defUnit.id === target.id ? coverBonus : 0;
        const defTarget = Math.max(2, Math.min(6, defUnit.defense + effAp - effCover - vDefBonus));

        let [defRolls, nextRngDef] = rollND6(rng, hitCount);
        rng = nextRngDef;

        const rerolled: number[] = [];
        const mustRerollSix = wBane || (wDecimate && !isUnitHalfOrLess(defUnit));
        const mustRerollFrag = wFragment && defUnit.defense >= 4 && defUnit.defense <= 6;

        if (mustRerollSix || mustRerollFrag) {
          defRolls = defRolls.map((r) => {
            const trig =
              (mustRerollSix && r === 6) ||
              (mustRerollFrag && r >= 4 && r <= 6 && r >= defTarget);
            if (trig) {
              const [nr, nRng] = rollD6(rng);
              rng = nRng;
              rerolled.push(nr);
              return nr;
            }
            return r;
          });
        }

        diceRecords.push({
          label: `Déf. ${defUnit.name}${poolLabel} (${defTarget}+${effAp > 0 ? `, AP${effAp}` : ''}${effCover > 0 ? ', Couvert' : ''})`,
          rolls: defRolls,
          target: defTarget,
          rerolled: rerolled.length > 0 ? rerolled : undefined,
        });

        let unsaved = defRolls.filter((r) => r < defTarget || r === 1).length;
        const ones = defRolls.filter((r) => r === 1).length;
        if (wShred && ones > 0) {
          unsaved += ones;
          details.push(`Shred : +${ones} blessure(s).`);
        }
        if (wScourge && ones > 0 && defUnit.id === target.id) {
          totalScourge += ones * 2;
          details.push(`Scourge : +${ones * 2} pts d'impact Moral/Mêlée.`);
        }

        const ignoresRegen = wBane || wRending || wUnstoppable;
        const alloc = applyWoundsToUnit(
          defUnit,
          unsaved,
          deadlyVal,
          state,
          rng,
          ignoresRegen,
          Boolean(ctx.fromSpell),
        );
        rng = alloc.nextRngState;
        if (alloc.woundIgnoreRecord) {
          diceRecords.push(alloc.woundIgnoreRecord);
        }
        if (defUnit.id === target.id) {
          totalWounds += alloc.appliedWounds;
          totalKills += alloc.kills;
        }
      };

      resolvePool(bucket.normal, 0, '');
      resolvePool(bucket.rending, 4, ' [Rending AP+4]');
    }
  }

  // Clear one-shot debuffs after attacker finishes attacking
  if (attacker.buffFlags.precisionDebuffOnce) {
    attacker.buffFlags.precisionDebuffOnce = false;
  }
  if (target.buffFlags.stealthOnce) {
    target.buffFlags.stealthOnce = false;
  }
  if (target.buffFlags.unpredictableTargetOnce) {
    target.buffFlags.unpredictableTargetOnce = false;
  }

  // Update rngState in place? Return via state or caller updates rngState.
  // Caller uses state.rngState directly if we mutate or return; let's store updated rng on state!
  state.rngState = rng;

  return {
    woundsDealt: totalWounds,
    scourgeBonusWounds: totalScourge,
    modelsKilled: totalKills,
    unitDestroyed: getAliveModels(target).length === 0,
    hitUnits: Array.from(hitUnitsSet),
    details,
    diceRecords,
    blastCenter,
  };
}

/**
 * Finds best Hero Quality within 6" for Morale Tests.
 */
export function getEffectiveMoraleQuality(unit: UnitState, state: GameState): { quality: number; heroUsed?: string } {
  let bestQ = unit.quality;
  let heroUsed: string | undefined;
  const uModels = getAliveModels(unit);
  if (uModels.length === 0) return { quality: bestQ };

  for (const ally of state.units) {
    if (ally.owner !== unit.owner || !ally.deployed || ally.shaken) continue;
    if (!isHeroUnit(ally, state)) continue;
    const hModels = getAliveModels(ally);
    if (hModels.length === 0) continue;
    const within6 = uModels.some((um) =>
      hModels.some((hm) => Math.max(0, edgeDist(um, hm)) <= 6.05),
    );
    if (within6 && ally.quality < bestQ) {
      bestQ = ally.quality;
      heroUsed = ally.name;
    }
  }
  return { quality: bestQ, heroUsed };
}

/**
 * Resolves a Morale Test for a unit (shooting <=50% or melee loser).
 */
export function resolveMoraleTest(
  unit: UnitState,
  state: GameState,
  isMeleeLoss: boolean,
): {
  passed: boolean;
  routed: boolean;
  shaken: boolean;
  details: string[];
  diceRecords: DiceRollRecord[];
} {
  const details: string[] = [];
  const diceRecords: DiceRollRecord[] = [];
  const alive = getAliveModels(unit);
  if (alive.length === 0) {
    return { passed: false, routed: true, shaken: false, details, diceRecords };
  }

  // Shaken units always fail Morale Tests
  let passed = false;
  if (unit.shaken) {
    details.push(`${unit.name} est déjà Shaken et échoue automatiquement au test de Moral.`);
  } else {
    const { quality, heroUsed } = getEffectiveMoraleQuality(unit, state);
    let moraleMod = 0;

    // Hive Bond / Valiant: +1 to Morale if hasn't activated and moved this round (or Enhanced)
    const hasEnhancedHive = unitHasMajorityRule(unit, 'Enhanced Hive Bond', state);
    const hasHiveBond = unitHasMajorityRule(unit, 'Hive Bond', state);
    const hasEnhancedValiant = unitHasMajorityRule(unit, 'Enhanced Valiant', state);
    const hasValiant = unitHasMajorityRule(unit, 'Valiant', state);

    const stationaryForBond = !(unit.activated && unit.movedThisRound);
    if (hasEnhancedHive || (hasHiveBond && stationaryForBond)) {
      moraleMod += 1;
      details.push(`Hive Bond (+1 Moral).`);
    } else if (hasEnhancedValiant || (hasValiant && stationaryForBond)) {
      moraleMod += 1;
      details.push(`Valiant (+1 Moral).`);
    }

    if (heroUsed) {
      details.push(`Hero (${heroUsed}) prête sa Quality ${quality}+.`);
    }

    const [roll, nextRng] = rollD6(state.rngState);
    state.rngState = nextRng;
    const effectiveRoll = roll === 6 ? 6 : roll === 1 ? 1 : roll + moraleMod;
    passed = roll === 6 || (roll !== 1 && effectiveRoll >= quality);

    diceRecords.push({
      label: `Test de Moral ${unit.name} (${quality}+${moraleMod ? ` +${moraleMod}` : ''})`,
      rolls: [roll],
      target: quality,
    });
  }

  // Clear one-time Enhanced Hive Bond after test
  if (unit.buffFlags.enhancedHiveBondOnce) {
    unit.buffFlags.enhancedHiveBondOnce = false;
  }

  if (!passed && unitHasMajorityRule(unit, 'Fearless', state)) {
    const [fRoll, nextRng] = rollD6(state.rngState);
    state.rngState = nextRng;
    diceRecords.push({ label: `Fearless ${unit.name} (4+)`, rolls: [fRoll], target: 4 });
    if (fRoll >= 4) {
      passed = true;
      details.push(`Fearless sauve le test de Moral (${fRoll}) !`);
    }
  }

  if (!passed && unitHasMajorityRule(unit, 'No Retreat', state)) {
    const woundsLeft = alive.reduce((s, m) => s + Math.max(0, m.tough - m.wounds), 0);
    const [nrRolls, nextRng] = rollND6(state.rngState, woundsLeft);
    state.rngState = nextRng;
    const extraWounds = nrRolls.filter((r) => r <= 3).length;
    diceRecords.push({ label: `No Retreat (1-3 = blessure)`, rolls: nrRolls });
    details.push(`No Retreat : test réussi, mais subit ${extraWounds} blessure(s) inévitable(s) !`);

    // Apply unavoidable wounds
    let rem = extraWounds;
    while (rem > 0) {
      const m = [...getAliveModels(unit)].sort((a, b) => b.wounds - a.wounds)[0];
      if (!m) break;
      m.wounds++;
      rem--;
      if (m.wounds >= m.tough) m.alive = false;
    }
    return {
      passed: true,
      routed: getAliveModels(unit).length === 0,
      shaken: false,
      details,
      diceRecords,
    };
  }

  if (passed) {
    details.push(`${unit.name} réussit son test de Moral.`);
    return { passed: true, routed: false, shaken: false, details, diceRecords };
  }

  // Failed Morale Test
  if (isMeleeLoss && isUnitHalfOrLess(unit)) {
    for (const m of unit.models) {
      m.alive = false;
      m.wounds = m.tough;
    }
    details.push(`${unit.name} échoue en mêlée à ≤50% : DÉROUTE (Rout, unité détruite) !`);
    return { passed: false, routed: true, shaken: false, details, diceRecords };
  }

  unit.shaken = true;
  details.push(`${unit.name} rate son test de Moral et devient SHAKEN !`);
  return { passed: false, routed: false, shaken: true, details, diceRecords };
}

export interface ExpectedDamageReport {
  expectedWounds: number;
  expectedKills: number;
  hitTarget: number;
  defTarget: number;
  coverActive: boolean;
  inRange: boolean;
  hasLoS: boolean;
}

/**
 * Analytical expected-damage calculator used by Utility AI and UI hover previews.
 */
export function calculateExpectedDamage(
  attacker: UnitState,
  target: UnitState,
  mode: 'shooting' | 'melee',
  state: GameState,
  isCharge = false,
  isHold = false,
  attackerPosOverride?: Vec2[],
): ExpectedDamageReport {
  const aModels = getAliveModels(attacker);
  const tModels = getAliveModels(target);
  if (aModels.length === 0 || tModels.length === 0) {
    return { expectedWounds: 0, expectedKills: 0, hitTarget: 6, defTarget: 6, coverActive: false, inRange: false, hasLoS: false };
  }

  const effectiveAModels = attackerPosOverride
    ? aModels.map((m, idx) => ({ ...m, x: attackerPosOverride[idx]?.x ?? m.x, y: attackerPosOverride[idx]?.y ?? m.y }))
    : aModels;

  const increasedRange = mode === 'shooting' && unitHasRule(attacker, 'Increased Shooting Range', state) ? 6 : 0;

  let totalExpectedWounds = 0;
  let anyInRange = false;
  let anyLoS = false;
  let repHitTarget = attacker.quality;
  let repDefTarget = target.defense;
  let repCover = false;

  const coverEval =
    mode === 'shooting'
      ? evaluateUnitCover(
          { ...attacker, models: effectiveAModels },
          target,
          state.units,
          state.terrain,
          false,
        )
      : { inCover: false, fromCoverTerrain: false, fromSightBlocker: false };

  let minD = Infinity;
  for (const am of effectiveAModels) {
    for (const tm of tModels) {
      const d = Math.max(0, edgeDist(am, tm));
      if (d < minD) minD = d;
    }
  }

  const targetStealth =
    mode === 'shooting' && minD > 9.0 && unitHasMajorityRule(target, 'Stealth', state);

  for (const am of effectiveAModels) {
    for (const w of am.weapons) {
      if (hasRule(w.rules, 'Limited') && w.used) continue;
      if (mode === 'shooting' && w.range <= 0) continue;
      if (mode === 'melee' && w.range > 0 && !hasRule(w.rules, 'Assault')) continue;

      const wIndirect = hasRule(w.rules, 'Indirect') && isHold;
      if (mode === 'shooting') {
        const effRange = w.range + increasedRange;
        const valid = tModels.some((tm) => {
          const inRng = Math.max(0, edgeDist(am, tm)) <= effRange + 0.05;
          if (!inRng) return false;
          anyInRange = true;
          const los = hasModelLineOfSight(
            am,
            attacker.id,
            attacker.owner,
            tm,
            target.id,
            state.units,
            state.terrain,
            wIndirect,
          );
          if (los) anyLoS = true;
          return los;
        });
        if (!valid) continue;
      } else {
        anyInRange = true;
        anyLoS = true;
      }

      const wReliable = hasRule(w.rules, 'Reliable');
      const wUnstoppable = unitHasRule(attacker, 'Unstoppable', state) || hasRule(w.rules, 'Unstoppable');
      const wPrecise = unitHasRule(attacker, 'Precise', state) || hasRule(w.rules, 'Precise');
      const wImprecise = unitHasRule(attacker, 'Imprecise', state) || hasRule(w.rules, 'Imprecise');
      const wThrust = unitHasRule(attacker, 'Thrust', state) || hasRule(w.rules, 'Thrust');
      const wRending = hasRule(w.rules, 'Rending');
      const wBane = hasRule(w.rules, 'Bane');
      const wSurge = unitHasRule(attacker, 'Surge', state) || hasRule(w.rules, 'Surge');
      const wRelentless = unitHasRule(attacker, 'Relentless', state) || hasRule(w.rules, 'Relentless');
      const wFurious = unitHasRule(attacker, 'Furious', state) || hasRule(w.rules, 'Furious');
      const wPredator = unitHasRule(attacker, 'Predator', state) || hasRule(w.rules, 'Predator');
      const wShred = hasRule(w.rules, 'Shred');
      const blastVal = getRuleValue(w.rules, 'Blast') ?? 0;
      const deadlyVal = getRuleValue(w.rules, 'Deadly') ?? 1;

      const fatigued = mode === 'melee' && attacker.fatigued;
      let hitMod = 0;
      if (!fatigued) {
        if (wPrecise) hitMod += 1;
        if (wImprecise) hitMod -= 1;
        if (mode === 'melee' && isCharge && wThrust) hitMod += 1;
        if (!wUnstoppable && targetStealth) hitMod -= 1;
      }
      const hitTarget = fatigued ? 6 : Math.max(2, Math.min(6, (wReliable ? 2 : attacker.quality) - hitMod));
      repHitTarget = hitTarget;

      const pHit = (7 - hitTarget) / 6;
      const pSix = fatigued ? 0 : 1 / 6;
      let expectedHits = w.attacks * pHit;

      if (!fatigued) {
        if (wSurge) expectedHits += w.attacks * pSix;
        if (wRelentless && mode === 'shooting' && minD > 9) expectedHits += w.attacks * pSix;
        if (wFurious && mode === 'melee' && isCharge) expectedHits += w.attacks * pSix;
        if (wPredator) expectedHits += w.attacks * pSix * pHit;
      }

      if (blastVal > 0) {
        expectedHits *= Math.min(blastVal, tModels.length);
      }

      const wIgnoresCover = hasRule(w.rules, 'Ignores Cover');
      let coverBonus = 0;
      if (mode === 'shooting' && blastVal === 0 && !wIgnoresCover) {
        if (wIndirect) {
          coverBonus = coverEval.fromCoverTerrain ? 1 : 0;
        } else {
          coverBonus = coverEval.inCover ? 1 : 0;
        }
      }
      if (coverBonus > 0) repCover = true;

      const ap =
        getWeaponDisplayAp(w) +
        (mode === 'melee' && isCharge && wThrust ? 1 : 0) +
        (target.piercingTargetTokens > 0 ? 1 : 0);
      const defTarget = Math.max(2, Math.min(6, target.defense + ap - coverBonus));
      repDefTarget = defTarget;

      let pFail = (defTarget - 1) / 6;
      if (wBane || (hasRule(w.rules, 'Decimate') && !isUnitHalfOrLess(target))) {
        pFail += (1 / 6) * pFail;
      }
      if (wRending) {
        const rendDef = Math.max(2, Math.min(6, target.defense + ap + 4 - coverBonus));
        const pRendFail = (rendDef - 1) / 6;
        const fracSix = pSix / Math.max(pHit, 1e-6);
        pFail = pFail * (1 - fracSix) + pRendFail * fracSix;
      }
      if (wShred) {
        pFail += 1 / 6;
      }

      const ignoresRegen = wBane || wRending || wUnstoppable;
      const ignoreSave = getBestWoundIgnoreRoll(target, state, ignoresRegen, false);
      const pNotIgnored = ignoreSave.targetRoll ? (ignoreSave.targetRoll - 1) / 6 : 1;

      const effDeadly = deadlyVal > 1 ? Math.min(deadlyVal, tModels[0].tough) : 1;
      totalExpectedWounds += expectedHits * pFail * pNotIgnored * effDeadly;
    }
  }

  const avgModelHp =
    tModels.reduce((s, m) => s + Math.max(1, m.tough - m.wounds), 0) / tModels.length;

  return {
    expectedWounds: Number(totalExpectedWounds.toFixed(2)),
    expectedKills: Number(Math.min(tModels.length, totalExpectedWounds / avgModelHp).toFixed(2)),
    hitTarget: repHitTarget,
    defTarget: repDefTarget,
    coverActive: repCover,
    inRange: anyInRange,
    hasLoS: anyLoS,
  };
}
