import type {
  AuraGrant,
  GameState,
  ModelState,
  SpecialRule,
  UnitState,
  Weapon,
} from './types';

export function normalizeRuleName(name: string): string {
  return name.trim().toLowerCase();
}

export function hasRule(rules: SpecialRule[], name: string): boolean {
  const target = normalizeRuleName(name);
  return rules.some((r) => normalizeRuleName(r.name) === target);
}

export function getRuleValue(rules: SpecialRule[], name: string): number | undefined {
  const target = normalizeRuleName(name);
  const found = rules.find((r) => normalizeRuleName(r.name) === target);
  return found?.value;
}

export function formatRule(rule: SpecialRule): string {
  return rule.value !== undefined ? `${rule.name}(${rule.value})` : rule.name;
}

export function getAliveModels(unit: UnitState): ModelState[] {
  return unit.models.filter((m) => m.alive);
}

export function getUnitStartingTough(unit: UnitState): number {
  return unit.models.reduce((acc, m) => acc + m.tough, 0);
}

export function getUnitRemainingWounds(unit: UnitState): number {
  return unit.models.reduce((acc, m) => (m.alive ? acc + Math.max(0, m.tough - m.wounds) : acc), 0);
}

export function isUnitHalfOrLess(unit: UnitState): boolean {
  const alive = getAliveModels(unit);
  if (alive.length === 0) return true;
  if (unit.startingSize === 1) {
    const m = alive[0];
    const remaining = m.tough - m.wounds;
    return remaining <= m.tough / 2;
  }
  return alive.length <= unit.startingSize / 2;
}

/**
 * Returns active Aura-granted rule names for a unit, respecting that dead aura bearers remove their aura.
 */
export function getActiveAuraRulesForUnit(unit: UnitState, state?: Pick<GameState, 'units' | 'auraGrants'>): SpecialRule[] {
  if (!state) return [];
  const granted: SpecialRule[] = [];
  for (const grant of state.auraGrants) {
    if (!grant.targetUnitIds.includes(unit.id)) continue;
    const bearer = state.units.find((u) => u.id === grant.sourceUnitId);
    if (!bearer || getAliveModels(bearer).length === 0) continue;
    // If bearer is in reserve (not deployed yet), only deployed/undeployed rules apply once deployed,
    // wait: PDF says "If this model is killed, picked models that are deployed lose the rule."
    granted.push({ name: grant.ruleName });
  }
  return granted;
}

export function getEffectiveUnitRules(unit: UnitState, state?: Pick<GameState, 'units' | 'auraGrants'>): SpecialRule[] {
  const combined = [...unit.rules, ...getActiveAuraRulesForUnit(unit, state)];
  if (unit.buffFlags.enhancedPlagueboundOnce) {
    combined.push({ name: 'Enhanced Plaguebound' });
  }
  if (unit.buffFlags.enhancedHiveBondOnce) {
    combined.push({ name: 'Enhanced Hive Bond' });
  }
  if (unit.buffFlags.rapidRushOnce) {
    combined.push({ name: 'Rapid Rush' });
  }
  if (unit.buffFlags.hitAndRunOnce) {
    combined.push({ name: 'Hit & Run Fighter' });
  }
  if (unit.buffFlags.stealthOnce) {
    combined.push({ name: 'Stealth' });
  }
  return combined;
}

export function unitHasRule(
  unit: UnitState,
  name: string,
  state?: Pick<GameState, 'units' | 'auraGrants'>,
): boolean {
  const target = normalizeRuleName(name);
  const unitRules = getEffectiveUnitRules(unit, state);
  if (unitRules.some((r) => normalizeRuleName(r.name) === target)) return true;
  return getAliveModels(unit).some((m) => m.rules.some((r) => normalizeRuleName(r.name) === target));
}

export function unitHasMajorityRule(
  unit: UnitState,
  name: string,
  state?: Pick<GameState, 'units' | 'auraGrants'>,
): boolean {
  const target = normalizeRuleName(name);
  const alive = getAliveModels(unit);
  if (alive.length === 0) return false;
  // Unit-level and aura/buff rules apply to all models in the unit
  const unitRules = getEffectiveUnitRules(unit, state);
  if (unitRules.some((r) => normalizeRuleName(r.name) === target)) return true;
  const count = alive.filter((m) => m.rules.some((r) => normalizeRuleName(r.name) === target)).length;
  return count > alive.length / 2;
}

export function getUnitRuleValue(
  unit: UnitState,
  name: string,
  state?: Pick<GameState, 'units' | 'auraGrants'>,
): number | undefined {
  const target = normalizeRuleName(name);
  const unitRules = getEffectiveUnitRules(unit, state);
  const found = unitRules.find((r) => normalizeRuleName(r.name) === target);
  if (found) return found.value;
  for (const m of getAliveModels(unit)) {
    const mf = m.rules.find((r) => normalizeRuleName(r.name) === target);
    if (mf) return mf.value;
  }
  return undefined;
}

export function getUnitCasterLevel(unit: UnitState, state?: Pick<GameState, 'units' | 'auraGrants'>): number {
  const cVal = getUnitRuleValue(unit, 'Caster', state);
  const cgVal = getUnitRuleValue(unit, 'Caster Group', state);
  const hasCG = unitHasRule(unit, 'Caster Group', state);
  return Math.max(cVal ?? 0, cgVal ?? (hasCG ? 1 : 0));
}

export function isHeroUnit(unit: UnitState, state?: Pick<GameState, 'units' | 'auraGrants'>): boolean {
  return unitHasRule(unit, 'Hero', state) || unitHasRule(unit, 'Unique Hero', state);
}

export function getModelEffectiveWeapons(model: ModelState): Weapon[] {
  return model.weapons.filter((w) => !(hasRule(w.rules, 'Limited') && w.used));
}

export function getUnitRangedWeapons(unit: UnitState): Weapon[] {
  const list: Weapon[] = [];
  for (const m of getAliveModels(unit)) {
    for (const w of getModelEffectiveWeapons(m)) {
      if (w.range > 0) list.push(w);
    }
  }
  return list;
}

export function getUnitMeleeWeapons(unit: UnitState): Weapon[] {
  const list: Weapon[] = [];
  for (const m of getAliveModels(unit)) {
    for (const w of getModelEffectiveWeapons(m)) {
      if (w.range === 0 || hasRule(w.rules, 'Assault')) list.push(w);
    }
  }
  return list;
}

export function getWeaponDisplayAp(weapon: Weapon): number {
  const apRule = getRuleValue(weapon.rules, 'AP');
  return Math.max(weapon.ap, apRule ?? 0);
}

export const AURA_RULE_MAP: Record<string, string> = {
  'Bounding Aura': 'Bounding',
  'Enhanced Plaguebound Aura': 'Enhanced Plaguebound',
  'Enhanced Hive Bond Aura': 'Enhanced Hive Bond',
  'Furious Aura': 'Furious',
  'Relentless Aura': 'Relentless',
  'Scout Aura': 'Scout',
  'Spell Resistance Aura': 'Spell Resistance',
  'Steadfast Aura': 'Steadfast',
  'Versatile Defense Aura': 'Versatile Defense',
  'Increased Shooting Range Aura': 'Increased Shooting Range',
  'Predator Aura': 'Predator',
  'Rapid Charge Aura': 'Rapid Charge',
  'Regeneration Aura': 'Regeneration',
};

/**
 * Automatically picks up to 2 friendly units (plus the bearer itself) for each Aura rule before battle starts.
 */
export function buildDefaultAuraGrants(units: UnitState[]): AuraGrant[] {
  const grants: AuraGrant[] = [];
  for (const bearer of units) {
    for (const r of bearer.rules) {
      const grantedRule = AURA_RULE_MAP[r.name];
      if (!grantedRule) continue;
      const allies = units
        .filter((u) => u.owner === bearer.owner && u.id !== bearer.id)
        .filter((u) => !u.rules.some((ur) => normalizeRuleName(ur.name) === normalizeRuleName(grantedRule)))
        .slice(0, 2)
        .map((u) => u.id);
      grants.push({
        sourceUnitId: bearer.id,
        ruleName: grantedRule,
        targetUnitIds: [bearer.id, ...allies],
      });
    }
  }
  return grants;
}

export const SPECIAL_RULE_DESCRIPTIONS: Record<string, string> = {
  Ambush: "Peut être gardé en réserve et déployé au début des rounds 2 à 4 à plus de 9\" des ennemis. Ne peut ni capturer ni contester d'objectifs ce round.",
  AP: 'AP(X) : La cible subit -X à ses jets de Défense contre cette arme.',
  Assault: 'Compte à la fois comme une arme de tir et une arme de mêlée.',
  Bane: 'Ignore Regeneration, et la cible doit relancer ses résultats de Défense non modifiés de 6.',
  Blast: "Blast(X) : Ignore le Couvert. Chaque touche est multipliée par X et répartie entre la cible et les ennemis à 3\" (max 1 touche par figurine par touche de base).",
  Bounding: "À l'activation, toutes les figurines avec cette règle peuvent se déplacer jusqu'à D3+1\".",
  Caster: "Caster(X) : Gagne X jetons de sort au début de chaque round (max 6). Peut dépenser des jetons pour lancer des sorts sur 4+.",
  'Caster Group': 'Compte comme ayant Caster(1).',
  Counter: "Frappe en premier avec cette arme lorsqu'il est chargé, sauf si Fatigued.",
  Deadly: "Deadly(X) : Résolu en premier. Chaque blessure est multipliée par X sur une seule figurine, sans déborder sur d'autres figurines.",
  Decimate: "Contre une cible à >50% de sa taille ou Tough, l'ennemi doit relancer les 6 non modifiés en Défense.",
  'Enhanced Hive Bond': "L'unité bénéficie toujours du +1 aux tests de Moral de Hive Bond, même après avoir bougé.",
  'Enhanced Plaguebound': 'Ignore les blessures via Plaguebound sur 5-6 au lieu de 6+.',
  'Enhanced Protected': 'Ignore les blessures via Protected sur 5-6 au lieu de 6+.',
  Fast: '+2" en Advance et +4" en Rush/Charge.',
  Fear: 'Fear(X) : En mêlée, les ennemis comptent comme ayant subi +X blessures lors du calcul du vainqueur.',
  Fearless: 'En cas de test de Moral raté, lancez 1d6 : sur 4+, le test est réussi.',
  Flying: 'Peut traverser unités et décors, ignore les terrains Difficiles et Dangereux, réussit les sauts.',
  Fragment: 'Contre les unités à Defense 4+ à 6+, la cible doit relancer les jets de Défense réussis (4-6).',
  Furious: 'En Charge, chaque 6 non modifié pour toucher génère +1 touche supplémentaire.',
  Hero: "Les unités amies à 6\" peuvent utiliser la Quality du Héros pour les tests de Moral s'il n'est pas Shaken.",
  'Hit & Run Fighter': "Une fois par round, peut se déplacer jusqu'à 3\" après une mêlée.",
  'Hive Bond': "Si la majorité a cette règle et n'a pas activé et bougé ce round, +1 aux tests de Moral.",
  'Ignores Cover': 'La cible ne bénéficie pas du bonus de +1 en Défense lié au Couvert.',
  Immobile: 'Ne peut pas se déplacer et ne peut effectuer que des actions Hold.',
  Impact: 'Impact(X) : En Charge (si non Fatigued), lance X dés avant la mêlée ; chaque 2+ inflige 1 touche.',
  Imprecise: '-1 aux jets pour toucher.',
  Indirect: "En Hold, peut tirer sans ligne de vue et ignore le Couvert des Sight Blockers.",
  'Increased Shooting Range': "+6\" de portée aux armes de tir.",
  Infiltrate: "Compte comme Ambush, mais peut se déployer à plus de 3\" des ennemis.",
  Limited: "Ne peut être utilisé qu'une seule fois par partie.",
  Mend: "Une fois par activation avant d'attaquer, soigne D3 blessures sur un allié Tough à 3\".",
  'No Retreat': "S'il rate un test de Moral, réussit à la place puis subit 1 blessure par 1-3 sur autant de dés que ses PV restants.",
  'Piercing Growth': 'Gagne 1 jeton au début de chaque round (max 4). Donne AP(+1) par tranche de 2 jetons.',
  'Piercing Target': 'Piercing Target(X) : Marque X ennemis à 18\" en LoS ; les alliés gagnent AP(+1) contre eux.',
  Plaguebound: 'Lancez 1 dé par blessure subie : ignorée sur 6+.',
  Precise: '+1 aux jets pour toucher.',
  'Precision Debuff': 'Une fois par activation, jusqu’à 3 ennemis à 18\" en LoS subissent -1 pour toucher une fois.',
  Predator: 'Chaque 6 non modifié pour toucher génère +1 jet d’attaque supplémentaire (non récursif).',
  Protected: 'Lancez 1 dé par blessure subie : ignorée sur 6+.',
  'Rapid Charge': '+4" en Charge.',
  'Rapid Rush': '+6" en Rush.',
  Regeneration: 'Lancez 1 dé par blessure subie : ignorée sur 5+.',
  Relentless: 'Au tir à >9", chaque 6 non modifié pour toucher génère +1 touche supplémentaire.',
  Reliable: 'Attaque toujours à Quality 2+.',
  Rending: 'Ignore Regeneration. Les 6 non modifiés pour toucher obtiennent AP(+4).',
  Scourge: "Chaque 1 non modifié en Défense compte comme 2 blessures supplémentaires pour le Moral/Mêlée.",
  Scout: 'Peut se déployer après les autres unités, jusqu’à 9" de sa zone de déploiement et à >9" des ennemis non-Scout.',
  'Self-Destruct': "Self-Destruct(X) : Inflige X touches automatiques à l'ennemi en mêlée s'il meurt ou à la fin du combat.",
  Shred: 'Chaque 1 non modifié en Défense inflige 1 blessure supplémentaire.',
  Slow: '-2" en Advance et -4" en Rush/Charge.',
  'Spell Amplifier': '+1 aux jets de lancement de sorts.',
  'Spell Conduit': 'Les Casters alliés à 12" peuvent lancer leurs sorts depuis cette position avec +1.',
  'Spell Resistance': 'Ignore les blessures de sorts sur 2+, et les autres blessures sur 6+.',
  Steadfast: "Si Shaken au début du round, lancez 1 dé : sur 4+, n'est plus Shaken.",
  Stealth: 'Si ciblé au tir à plus de 9", les attaquants subissent -1 pour toucher.',
  'Stealth Buff': "Une fois par activation, jusqu'à 3 alliés à 12\" gagnent Stealth une fois.",
  Strider: 'Ignore les effets du Terrain Difficile.',
  Surge: 'Chaque 6 non modifié pour toucher génère +1 touche supplémentaire.',
  Thrust: 'En Charge, gagne +1 pour toucher et AP(+1) en mêlée.',
  Tough: 'Tough(X) : La figurine possède X points de vie avant d’être retirée du jeu.',
  'Unique Hero': 'Compte comme Hero, limité à 1 par armée.',
  'Unpredictable Fighter': 'En mêlée, lancez 1d6 : 1-3 donne AP(+1), 4-6 donne +1 pour toucher.',
  Unstoppable: 'Ignore Regeneration et tous les modificateurs négatifs externes.',
  Unwieldy: 'Frappe en dernier lors des charges.',
  Valiant: '+1 aux tests de Moral tant que l’unité n’a pas activé et bougé ce round.',
  'Versatile Defense': "Si non activé et immobile, choisit +1 Defense ou -1 pour toucher ennemi à chaque attaque.",
  'Versatile Expert': "À l'activation, choisit +1 AP sur ses armes ou +1 aux jets pour toucher jusqu'à la fin de l'activation.",
};

export function getSpecialRuleDescription(name: string): string {
  const clean = name.replace(/\(.*\)$/, '').trim();
  if (SPECIAL_RULE_DESCRIPTIONS[clean]) return SPECIAL_RULE_DESCRIPTIONS[clean];
  const auraKey = Object.keys(SPECIAL_RULE_DESCRIPTIONS).find(
    (k) => normalizeRuleName(k) === normalizeRuleName(clean),
  );
  if (auraKey) return SPECIAL_RULE_DESCRIPTIONS[auraKey];
  if (AURA_RULE_MAP[clean]) {
    const base = AURA_RULE_MAP[clean];
    return `Aura : Donne ${base} à cette unité et jusqu'à 2 unités alliées tant que le porteur est en vie.`;
  }
  return `Règle spéciale : ${name}`;
}
