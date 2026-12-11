import { resolveDirectHits } from './combat';
import {
  edgeDist,
  hasModelLineOfSight,
} from './geometry';
import { rollD6 } from './rng';
import {
  getAliveModels,
  getUnitCasterLevel,
  unitHasRule,
} from './ruleHelpers';
import type {
  DiceRollRecord,
  FactionId,
  GameState,
  ModelState,
  UnitState,
  VisualEvent,
} from './types';

export interface SpellDefinition {
  id: string;
  name: string;
  faction: 'plague_disciples' | 'alien_hives';
  cost: number;
  range: number;
  targetType: 'enemy' | 'friendly';
  maxTargets: number;
  requiresLoS: boolean;
  description: string;
}

export const ALL_SPELLS: SpellDefinition[] = [
  // Plague Disciples Spells (PDF p.3)
  {
    id: 'aura_of_pestilence',
    name: 'Aura of Pestilence',
    faction: 'plague_disciples',
    cost: 1,
    range: 18,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 18" en LoS compte comme en Terrain Difficile une fois.',
  },
  {
    id: 'rapid_putrefaction',
    name: 'Rapid Putrefaction',
    faction: 'plague_disciples',
    cost: 1,
    range: 12,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 12" en LoS subit 2 touches AP(1) et Decimate.',
  },
  {
    id: 'blessed_virus',
    name: 'Blessed Virus',
    faction: 'plague_disciples',
    cost: 2,
    range: 12,
    targetType: 'friendly',
    maxTargets: 2,
    requiresLoS: false,
    description: "Jusqu'à 2 alliés à 12\" gagnent Rapid Rush (+6\" en Rush) une fois.",
  },
  {
    id: 'rot_wave',
    name: 'Rot Wave',
    faction: 'plague_disciples',
    cost: 2,
    range: 18,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 18" en LoS subit 4 touches.',
  },
  {
    id: 'plague_boon',
    name: 'Plague Boon',
    faction: 'plague_disciples',
    cost: 3,
    range: 18,
    targetType: 'friendly',
    maxTargets: 3,
    requiresLoS: false,
    description: "Jusqu'à 3 alliés à 18\" gagnent Enhanced Plaguebound (5+) une fois.",
  },
  {
    id: 'plague_malediction',
    name: 'Plague Malediction',
    faction: 'plague_disciples',
    cost: 3,
    range: 24,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 24" en LoS subit 3 touches AP(4).',
  },

  // Alien Hives Spells (PDF p.3)
  {
    id: 'terror_seeker',
    name: 'Terror Seeker',
    faction: 'alien_hives',
    cost: 1,
    range: 12,
    targetType: 'friendly',
    maxTargets: 1,
    requiresLoS: false,
    description: '1 allié à 12" gagne Hit & Run Fighter une fois.',
  },
  {
    id: 'hive_shriek',
    name: 'Hive Shriek',
    faction: 'alien_hives',
    cost: 1,
    range: 18,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 18" en LoS subit 2 touches AP(1).',
  },
  {
    id: 'animate_spirit',
    name: 'Animate Spirit',
    faction: 'alien_hives',
    cost: 2,
    range: 12,
    targetType: 'friendly',
    maxTargets: 2,
    requiresLoS: false,
    description: "Jusqu'à 2 alliés à 12\" gagnent Enhanced Hive Bond une fois.",
  },
  {
    id: 'overwhelming_strike',
    name: 'Overwhelming Strike',
    faction: 'alien_hives',
    cost: 2,
    range: 12,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 12" en LoS subit 4 touches avec Fragment.',
  },
  {
    id: 'infuse_bloodthirst',
    name: 'Infuse Bloodthirst',
    faction: 'alien_hives',
    cost: 3,
    range: 24,
    targetType: 'enemy',
    maxTargets: 3,
    requiresLoS: true,
    description: "Jusqu'à 3 ennemis à 24\" en LoS : les alliés gagnent Unpredictable Fighter contre eux une fois.",
  },
  {
    id: 'psychic_blast',
    name: 'Psychic Blast',
    faction: 'alien_hives',
    cost: 3,
    range: 18,
    targetType: 'enemy',
    maxTargets: 1,
    requiresLoS: true,
    description: '1 ennemi à 18" en LoS subit 6 touches AP(2).',
  },
];

export function getSpellsForFaction(faction: FactionId): SpellDefinition[] {
  if (faction === 'plague_disciples') {
    return ALL_SPELLS.filter((s) => s.faction === 'plague_disciples');
  }
  if (faction === 'alien_hives') {
    return ALL_SPELLS.filter((s) => s.faction === 'alien_hives');
  }
  return ALL_SPELLS;
}

/**
 * Checks if a caster can cast a spell on targetUnit, factoring in Spell Conduit within 12".
 */
export function canCasterTargetUnit(
  caster: UnitState,
  target: UnitState,
  spell: SpellDefinition,
  state: GameState,
): { valid: boolean; viaConduit: boolean; originModel?: ModelState } {
  if (!caster.deployed || !target.deployed) return { valid: false, viaConduit: false };
  const cModels = getAliveModels(caster);
  const tModels = getAliveModels(target);
  if (cModels.length === 0 || tModels.length === 0) return { valid: false, viaConduit: false };

  if (spell.targetType === 'friendly' && target.owner !== caster.owner) {
    return { valid: false, viaConduit: false };
  }
  if (spell.targetType === 'enemy' && target.owner === caster.owner) {
    return { valid: false, viaConduit: false };
  }

  // Direct check from caster
  for (const cm of cModels) {
    for (const tm of tModels) {
      if (Math.max(0, edgeDist(cm, tm)) <= spell.range + 0.05) {
        if (
          !spell.requiresLoS ||
          hasModelLineOfSight(
            cm,
            caster.id,
            caster.owner,
            tm,
            target.id,
            state.units,
            state.terrain,
            false,
          )
        ) {
          return { valid: true, viaConduit: false, originModel: cm };
        }
      }
    }
  }

  // Check Spell Conduit within 12" (Alien Hives PDF p.3)
  const conduits = state.units.filter(
    (u) =>
      u.owner === caster.owner &&
      u.id !== caster.id &&
      u.deployed &&
      !u.shaken &&
      unitHasRule(u, 'Spell Conduit', state),
  );
  for (const conduit of conduits) {
    const condModels = getAliveModels(conduit);
    const inConduitRange = condModels.some((cd) =>
      cModels.some((cm) => Math.max(0, edgeDist(cd, cm)) <= 12.05),
    );
    if (!inConduitRange) continue;
    for (const cd of condModels) {
      for (const tm of tModels) {
        if (Math.max(0, edgeDist(cd, tm)) <= spell.range + 0.05) {
          if (
            !spell.requiresLoS ||
            hasModelLineOfSight(
              cd,
              conduit.id,
              conduit.owner,
              tm,
              target.id,
              state.units,
              state.terrain,
              false,
            )
          ) {
            return { valid: true, viaConduit: true, originModel: cd };
          }
        }
      }
    }
  }

  return { valid: false, viaConduit: false };
}

export interface SpellCastOutcome {
  success: boolean;
  details: string[];
  diceRecords: DiceRollRecord[];
  events: VisualEvent[];
}

export function resolveSpellCast(
  caster: UnitState,
  spell: SpellDefinition,
  targetIds: string[],
  boostCasterIds: string[],
  counterCasterIds: string[],
  state: GameState,
): SpellCastOutcome {
  const details: string[] = [];
  const diceRecords: DiceRollRecord[] = [];
  const events: VisualEvent[] = [];

  if (caster.spellTokens < spell.cost) {
    return { success: false, details: ['Pas assez de jetons de sort.'], diceRecords, events };
  }
  if (caster.spellsCastThisActivation.includes(spell.id)) {
    return { success: false, details: ['Un même sort ne peut être tenté qu’une fois par activation.'], diceRecords, events };
  }

  const cModels = getAliveModels(caster);
  if (cModels.length === 0) {
    return { success: false, details: ['Lanceur détruit.'], diceRecords, events };
  }

  const validTargets: UnitState[] = [];
  let usedConduit = false;
  let originModel = cModels[0];

  for (const tid of targetIds.slice(0, spell.maxTargets)) {
    const tu = state.units.find((u) => u.id === tid);
    if (!tu) continue;
    const chk = canCasterTargetUnit(caster, tu, spell, state);
    if (chk.valid) {
      validTargets.push(tu);
      if (chk.viaConduit) usedConduit = true;
      if (chk.originModel) originModel = chk.originModel;
    }
  }

  if (validTargets.length === 0) {
    return { success: false, details: ['Aucune cible valide à portée / LoS.'], diceRecords, events };
  }

  // Spend caster tokens & record attempt
  caster.spellTokens -= spell.cost;
  caster.spellsCastThisActivation.push(spell.id);

  let mod = 0;
  if (unitHasRule(caster, 'Spell Amplifier', state)) {
    mod += 1;
    details.push('Spell Amplifier : +1 au jet.');
  }
  if (usedConduit) {
    mod += 1;
    details.push('Spell Conduit : +1 au jet.');
  }

  // Boost / Counter tokens from other casters within 18"
  const spendHelperToken = (helperId: string, delta: number) => {
    const helper = state.units.find((u) => u.id === helperId);
    if (!helper || !helper.deployed || helper.id === caster.id || helper.spellTokens <= 0) return;
    if (getUnitCasterLevel(helper, state) <= 0) return;
    const hModels = getAliveModels(helper);
    const within18 = hModels.some((hm) =>
      cModels.some((cm) => Math.max(0, edgeDist(hm, cm)) <= 18.05),
    );
    if (within18) {
      helper.spellTokens -= 1;
      mod += delta;
      details.push(`${helper.name} dépense 1 jeton (${delta > 0 ? '+1' : '-1'}).`);
    }
  };

  for (const bid of boostCasterIds) spendHelperToken(bid, +1);
  for (const cid of counterCasterIds) spendHelperToken(cid, -1);

  const [roll, nextRng] = rollD6(state.rngState);
  state.rngState = nextRng;
  const effRoll = roll === 6 ? 6 : roll === 1 ? 1 : roll + mod;
  const success = roll === 6 || (roll !== 1 && effRoll >= 4);

  diceRecords.push({
    label: `Incantation ${spell.name} (${4}+${mod !== 0 ? ` mod ${mod > 0 ? '+' : ''}${mod}` : ''})`,
    rolls: [roll],
    target: 4,
  });

  if (!success) {
    details.push(`Échec du sort ${spell.name} (${roll}${mod !== 0 ? ` -> ${effRoll}` : ''}).`);
    return { success: false, details, diceRecords, events };
  }

  details.push(`${spell.name} réussi !`);

  for (const tu of validTargets) {
    const tm = getAliveModels(tu)[0];
    if (tm) {
      events.push({
        id: `ev_spell_${state.nextIdCounter++}`,
        type: 'spell',
        from: { x: originModel.x, y: originModel.y },
        to: { x: tm.x, y: tm.y },
        color: spell.faction === 'plague_disciples' ? '#84cc16' : '#c084fc',
        createdAt: Date.now(),
      });
    }

    switch (spell.id) {
      case 'aura_of_pestilence':
        tu.buffFlags.difficultTerrainOnce = true;
        details.push(`${tu.name} compte comme en Terrain Difficile (1x).`);
        break;
      case 'rapid_putrefaction': {
        const res = resolveDirectHits(
          caster,
          tu,
          2,
          [{ name: 'AP', value: 1 }, { name: 'Decimate' }],
          state,
          state.rngState,
          true,
        );
        state.rngState = res.nextRngState;
        details.push(...res.details);
        diceRecords.push(...res.diceRecords);
        break;
      }
      case 'blessed_virus':
        tu.buffFlags.rapidRushOnce = true;
        details.push(`${tu.name} gagne Rapid Rush (+6" en Rush, 1x).`);
        break;
      case 'rot_wave': {
        const res = resolveDirectHits(caster, tu, 4, [], state, state.rngState, true);
        state.rngState = res.nextRngState;
        details.push(...res.details);
        diceRecords.push(...res.diceRecords);
        break;
      }
      case 'plague_boon':
        tu.buffFlags.enhancedPlagueboundOnce = true;
        details.push(`${tu.name} gagne Enhanced Plaguebound (5+, 1x).`);
        break;
      case 'plague_malediction': {
        const res = resolveDirectHits(
          caster,
          tu,
          3,
          [{ name: 'AP', value: 4 }],
          state,
          state.rngState,
          true,
        );
        state.rngState = res.nextRngState;
        details.push(...res.details);
        diceRecords.push(...res.diceRecords);
        break;
      }
      case 'terror_seeker':
        tu.buffFlags.hitAndRunOnce = true;
        details.push(`${tu.name} gagne Hit & Run Fighter (1x).`);
        break;
      case 'hive_shriek': {
        const res = resolveDirectHits(
          caster,
          tu,
          2,
          [{ name: 'AP', value: 1 }],
          state,
          state.rngState,
          true,
        );
        state.rngState = res.nextRngState;
        details.push(...res.details);
        diceRecords.push(...res.diceRecords);
        break;
      }
      case 'animate_spirit':
        tu.buffFlags.enhancedHiveBondOnce = true;
        details.push(`${tu.name} gagne Enhanced Hive Bond (1x).`);
        break;
      case 'overwhelming_strike': {
        const res = resolveDirectHits(
          caster,
          tu,
          4,
          [{ name: 'Fragment' }],
          state,
          state.rngState,
          true,
        );
        state.rngState = res.nextRngState;
        details.push(...res.details);
        diceRecords.push(...res.diceRecords);
        break;
      }
      case 'infuse_bloodthirst':
        tu.buffFlags.unpredictableTargetOnce = true;
        details.push(`Les attaques contre ${tu.name} bénéficient d'Unpredictable Fighter (1x).`);
        break;
      case 'psychic_blast': {
        const res = resolveDirectHits(
          caster,
          tu,
          6,
          [{ name: 'AP', value: 2 }],
          state,
          state.rngState,
          true,
        );
        state.rngState = res.nextRngState;
        details.push(...res.details);
        diceRecords.push(...res.diceRecords);
        break;
      }
    }
  }

  return { success: true, details, diceRecords, events };
}
