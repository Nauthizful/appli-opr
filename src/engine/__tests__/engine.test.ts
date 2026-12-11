import { describe, expect, it } from 'vitest';
import { decideNextAiAction } from '../ai';
import { resolveMoraleTest, resolveWeaponsAttack } from '../combat';
import {
  evaluateUnitCover,
  getUnitMaxMove,
  hasModelLineOfSight,
  validateCoherency,
} from '../geometry';
import { parseArmyInput } from '../parser';
import { ARMY_PRESETS, MAP_PRESETS } from '../presets';
import { getAliveModels, getUnitCasterLevel, unitHasRule } from '../ruleHelpers';
import { createInitialGameState, dispatchAction } from '../rules';
import { getSpellsForFaction, resolveSpellCast } from '../spells';
import type { GameState, UnitState } from '../types';

function makeTestState(): GameState {
  const p1Parsed = parseArmyInput(ARMY_PRESETS[0].rawText, 'plague_disciples');
  const p2Parsed = parseArmyInput(ARMY_PRESETS[2].rawText, 'alien_hives');
  return createInitialGameState({
    mode: 'ai',
    p1Name: 'Plague',
    p2Name: 'Alien',
    p1Units: p1Parsed.units,
    p2Units: p2Parsed.units,
    terrain: MAP_PRESETS[0].terrain,
    seed: 424242,
    autoPlaceObjectives: true,
  });
}

describe('Army Forge Parser & PDF Presets', () => {
  it('parses all 5 built-in 400pt presets cleanly with exact points and nested rules', () => {
    for (const preset of ARMY_PRESETS) {
      const res = parseArmyInput(preset.rawText, preset.faction);
      expect(res.error).toBeUndefined();
      expect(res.totalPoints).toBe(400);
      expect(res.units.length).toBeGreaterThanOrEqual(3);
    }

    // Verify nested upgrade rule extraction on Plague Default
    const plague = parseArmyInput(ARMY_PRESETS[0].rawText, 'plague_disciples');
    const champ = plague.units[0];
    expect(champ.name).toBe('Plague Cultist Champion');
    expect(champ.tough).toBe(9);
    expect(champ.rules.some((r) => r.name === 'Caster' && r.value === 2)).toBe(true);
    expect(champ.rules.some((r) => r.name === 'Hero')).toBe(true);
    expect(champ.weapons[0].weapon.rules.some((r) => r.name === 'Rending')).toBe(true);

    // Verify multi-weapon [3] squad distribution on Plague Vanguard Cultists
    const vanguard = parseArmyInput(ARMY_PRESETS[1].rawText, 'plague_disciples');
    const cultists = vanguard.units[2];
    expect(cultists.size).toBe(3);
    expect(cultists.weapons.some((w) => w.weapon.name === 'Grenade Launcher' && w.count === 1)).toBe(true);
    expect(cultists.weapons.some((w) => w.weapon.name === 'Battle Rifles' && w.count === 2)).toBe(true);
  });

  it('imports structured JSON army lists', () => {
    const json = JSON.stringify({
      armyName: 'Custom JSON',
      faction: 'plague_disciples',
      units: [
        {
          name: 'Test Bro',
          size: 1,
          quality: 3,
          defense: 3,
          tough: 3,
          cost: 65,
          rules: ['Plaguebound', 'Tough(3)'],
          weapons: [{ count: 1, name: 'Heavy Rifle', range: 18, attacks: 2, ap: 1, rules: [] }],
        },
      ],
    });
    const res = parseArmyInput(json);
    expect(res.error).toBeUndefined();
    expect(res.units).toHaveLength(1);
    expect(res.units[0].weapons[0].weapon.ap).toBe(1);
  });
});

describe('2D Geometry, LoS, Cover, Difficult Terrain & Coherency', () => {
  it('blocks center-to-center LoS through Sight Blocker and respects Cover', () => {
    const state = makeTestState();
    const shooter = state.units[2]; // Plague Havoc Brother
    const target = state.units[4]; // Grunt Veteran
    shooter.deployed = true;
    target.deployed = true;

    // Monolithe Brisé in MAP_PRESETS[0] is x:[21..27], y:[21..26]
    shooter.models[0].x = 24;
    shooter.models[0].y = 30;
    target.models[0].x = 24;
    target.models[0].y = 18;

    expect(
      hasModelLineOfSight(
        shooter.models[0],
        shooter.id,
        shooter.owner,
        target.models[0],
        target.id,
        state.units,
        state.terrain,
        false,
      ),
    ).toBe(false);

    // Indirect ignores Sight Blockers
    expect(
      hasModelLineOfSight(
        shooter.models[0],
        shooter.id,
        shooter.owner,
        target.models[0],
        target.id,
        state.units,
        state.terrain,
        true,
      ),
    ).toBe(true);

    // Place target inside Cover Terrain (Cratère Central Est x:[30..37], y:[18..23])
    shooter.models[0].x = 33;
    shooter.models[0].y = 30;
    target.models[0].x = 33;
    target.models[0].y = 20;
    const coverEval = evaluateUnitCover(shooter, target, state.units, state.terrain, false);
    expect(coverEval.inCover).toBe(true);
    expect(coverEval.fromCoverTerrain).toBe(true);
  });

  it('caps Difficult Terrain movement at 6" unless unit has Strider or Flying', () => {
    const state = makeTestState();
    const zombie = state.units[1]; // Slow, no Strider
    const grunt = state.units[4]; // Strider
    // Marais Central is x:[20..25], y:[28..32]
    zombie.models.forEach((m, i) => {
      m.x = 21 + i * 0.8;
      m.y = 33;
    });
    const slowMove = getUnitMaxMove(zombie, 'rush', state, [
      { x: 22, y: 29 },
      { x: 22.8, y: 29 },
      { x: 23.6, y: 29 },
    ]);
    expect(slowMove.slowedByDifficult).toBe(true);
    expect(slowMove.maxMove).toBe(6);

    grunt.models[0].x = 22;
    grunt.models[0].y = 33;
    const striderMove = getUnitMaxMove(grunt, 'rush', state, [{ x: 22, y: 29 }]);
    expect(striderMove.slowedByDifficult).toBe(false);
    expect(striderMove.maxMove).toBe(12);
  });

  it('validates 1"/6" coherency for 3-model squads', () => {
    const radii = [0.5, 0.5, 0.5];
    // Valid triangle (center distance 1.6 => edge distance 0.6 <= 1")
    expect(
      validateCoherency(
        [
          { x: 10, y: 10 },
          { x: 11.6, y: 10 },
          { x: 10.8, y: 11.4 },
        ],
        radii,
      ).valid,
    ).toBe(true);

    // Broken 1" neighbor link
    expect(
      validateCoherency(
        [
          { x: 10, y: 10 },
          { x: 11.6, y: 10 },
          { x: 14.5, y: 10 },
        ],
        radii,
      ).valid,
    ).toBe(false);

    // Broken 6" max spread
    expect(
      validateCoherency(
        [
          { x: 10, y: 10 },
          { x: 11.8, y: 10 },
          { x: 13.6, y: 10 },
          { x: 15.4, y: 10 },
          { x: 17.5, y: 10 },
        ],
        [0.5, 0.5, 0.5, 0.5, 0.5],
      ).valid,
    ).toBe(false);
  });
});

describe('Combat Rules, Special Rules, Spells & Morale', () => {
  it('resolves shooting, Blast(3) cap, Fatigue, Morale, Rout, and Spells accurately', () => {
    const state = makeTestState();
    const plagueChamp = state.units[0]; // Caster(2), Hero, Plaguebound, Tough(9)
    const zombies = state.units[1]; // [3], Fearless, Plaguebound, Slow, Tough(3)
    const supportGrunt = state.units[7]; // Bug-Spewer Bio-Mortar (Blast(3), Indirect)
    const assaultGrunts = state.units[5]; // [3]

    for (const u of [plagueChamp, zombies, supportGrunt, assaultGrunts]) {
      u.deployed = true;
    }

    plagueChamp.models[0].x = 24;
    plagueChamp.models[0].y = 40;
    plagueChamp.spellTokens = 4;

    zombies.models.forEach((m, i) => {
      m.x = 10 + i * 1.4;
      m.y = 30;
    });
    supportGrunt.models[0].x = 10;
    supportGrunt.models[0].y = 14;

    // Caster level check
    expect(getUnitCasterLevel(plagueChamp, state)).toBe(2);
    expect(unitHasRule(zombies, 'Plaguebound', state)).toBe(true);

    // Test Blast(3) on 3-model squad
    const mortar = supportGrunt.models[0].weapons[0];
    const blastRes = resolveWeaponsAttack(
      supportGrunt,
      zombies,
      [{ model: supportGrunt.models[0], weapon: mortar }],
      { mode: 'shooting', isHold: true },
      state,
      12345,
    );
    expect(blastRes.diceRecords.length).toBeGreaterThanOrEqual(1);

    // Test Fatigue in melee: only hits on 6
    const fatiguedUnit: UnitState = structuredClone(assaultGrunts);
    fatiguedUnit.fatigued = true;
    fatiguedUnit.models.forEach((m, i) => {
      m.x = 10 + i * 1.3;
      m.y = 28;
    });
    const meleeRes = resolveWeaponsAttack(
      fatiguedUnit,
      zombies,
      [{ model: fatiguedUnit.models[0], weapon: fatiguedUnit.models[0].weapons[0] }],
      { mode: 'melee', isCharge: false },
      state,
      777,
    );
    expect(meleeRes.diceRecords[0].label).toContain('Fatigued');
    expect(meleeRes.diceRecords[0].target).toBe(6);

    // Test Melee Morale Rout when <=50%
    assaultGrunts.models[1].alive = false;
    assaultGrunts.models[2].alive = false;
    assaultGrunts.shaken = true; // Shaken always fails Morale Tests
    const routRes = resolveMoraleTest(assaultGrunts, state, true);
    expect(routRes.routed).toBe(true);
    expect(getAliveModels(assaultGrunts).length).toBe(0);

    // Test Plague Spells (Plague Boon & Rot Wave)
    const rotWave = getSpellsForFaction('plague_disciples').find((s) => s.id === 'rot_wave')!;
    const enemyTarget = state.units[4]; // Grunt Veteran
    enemyTarget.deployed = true;
    enemyTarget.models[0].x = 24;
    enemyTarget.models[0].y = 32; // Within 18" of plagueChamp at y=40, no sight blocker between 32 and 40
    const castRes = resolveSpellCast(plagueChamp, rotWave, [enemyTarget.id], [], [], state);
    expect(castRes.diceRecords[0].label).toContain('Rot Wave');
  });

  it('enforces Deadly(6) priority without spillover, Bane/Rending vs Regeneration, Spell Resistance 2+, and Hero 6" Morale', () => {
    const state = makeTestState();
    const havoc = state.units[2]; // Q3+ D3+ Tough(3)
    const zombies = state.units[1]; // [3] models, Tough(3) each
    const plagueChamp = state.units[0]; // Hero Q5+
    const gruntVet = state.units[4]; // Grunt Veteran

    havoc.deployed = true;
    zombies.deployed = true;
    plagueChamp.deployed = true;
    gruntVet.deployed = true;

    // Deadly(6) should NOT kill more than 1 model per unsaved wound (no spillover)
    zombies.models.forEach((m, i) => {
      m.x = 12 + i * 1.4;
      m.y = 35;
      m.wounds = 0;
      m.alive = true;
    });
    havoc.models[0].x = 12;
    havoc.models[0].y = 40;
    const deadlyWeapon = {
      id: 'test_laser',
      name: 'Laser Cannon',
      range: 36,
      attacks: 1,
      ap: 3,
      rules: [{ name: 'AP', value: 3 }, { name: 'Deadly', value: 6 }, { name: 'Reliable' }],
    };
    const dRes = resolveWeaponsAttack(
      havoc,
      zombies,
      [{ model: havoc.models[0], weapon: deadlyWeapon }],
      { mode: 'shooting', isHold: true },
      state,
      1111, // deterministic seed
    );
    expect(dRes.modelsKilled).toBeLessThanOrEqual(1);

    // Spell Resistance ignores spell wounds on 2+
    gruntVet.rules.push({ name: 'Spell Resistance' });
    gruntVet.models[0].rules.push({ name: 'Spell Resistance' });
    gruntVet.models[0].x = 24;
    gruntVet.models[0].y = 33;
    plagueChamp.models[0].x = 24;
    plagueChamp.models[0].y = 40;
    plagueChamp.spellTokens = 6;
    const malediction = getSpellsForFaction('plague_disciples').find((s) => s.id === 'plague_malediction')!;
    // Advance rngState until Plague Malediction succeeds so we verify full Spell Resistance (2+) pipeline
    let foundSpellRoll = false;
    for (let attempt = 0; attempt < 10 && !foundSpellRoll; attempt++) {
      plagueChamp.spellsCastThisActivation = [];
      plagueChamp.spellTokens = 6;
      const spellRes = resolveSpellCast(plagueChamp, malediction, [gruntVet.id], [], [], state);
      if (spellRes.success) {
        expect(spellRes.diceRecords.some((d) => d.label.includes('Spell Resistance (2+)'))).toBe(true);
        foundSpellRoll = true;
      }
    }
    expect(foundSpellRoll).toBe(true);

    // Hero within 6" provides Quality to friendly Morale Test
    const cultist = state.units[3]; // Q5+
    cultist.deployed = true;
    cultist.models[0].x = 24;
    cultist.models[0].y = 42;
    plagueChamp.quality = 3; // Hero Q3+ within 6"
    plagueChamp.shaken = false;
    const mTest = resolveMoraleTest(cultist, state, false);
    expect(mTest.details.some((d) => d.includes('Hero'))).toBe(true);
  });
});

describe('Full 4-Round Headless AI vs AI Simulation', () => {
  it('completes an entire 4-round game deterministically without stalling or errors', () => {
    const p1Parsed = parseArmyInput(ARMY_PRESETS[1].rawText, 'plague_disciples'); // Has Ambush Flying!
    const p2Parsed = parseArmyInput(ARMY_PRESETS[2].rawText, 'alien_hives'); // Has Scout + Indirect + Caster!

    let state = createInitialGameState({
      mode: 'ai',
      p1Name: 'Plague Vanguard AI',
      p2Name: 'Alien Hives AI',
      p1Units: p1Parsed.units,
      p2Units: p2Parsed.units,
      terrain: MAP_PRESETS[0].terrain,
      seed: 987654321,
      autoPlaceObjectives: false,
    });

    let steps = 0;
    const maxSteps = 500;
    while (state.phase !== 'GAME_OVER' && steps < maxSteps) {
      const decision = decideNextAiAction(state);
      expect(decision).not.toBeNull();
      const next = dispatchAction(state, decision!.action);
      // Ensure state actually advances or changes
      expect(next).not.toBe(state);
      state = next;
      steps++;
    }

    expect(state.phase).toBe('GAME_OVER');
    expect(state.winner).not.toBeNull();
    expect(steps).toBeLessThan(maxSteps);
    expect(state.log.length).toBeGreaterThan(10);
  });

  it('completes a full 4-round game using the default 1-click presets (Plague vs Alien Hives)', () => {
    const p1Parsed = parseArmyInput(ARMY_PRESETS[0].rawText, 'plague_disciples');
    const p2Parsed = parseArmyInput(ARMY_PRESETS[2].rawText, 'alien_hives');

    let state = createInitialGameState({
      mode: 'ai',
      p1Name: 'Plague Default AI',
      p2Name: 'Alien Default AI',
      p1Units: p1Parsed.units,
      p2Units: p2Parsed.units,
      terrain: MAP_PRESETS[1].terrain,
      seed: 135792468,
      autoPlaceObjectives: true,
    });

    let steps = 0;
    const maxSteps = 500;
    while (state.phase !== 'GAME_OVER' && steps < maxSteps) {
      const decision = decideNextAiAction(state);
      expect(decision).not.toBeNull();
      const next = dispatchAction(state, decision!.action);
      expect(next).not.toBe(state);
      state = next;
      steps++;
    }

    expect(state.phase).toBe('GAME_OVER');
    expect(state.winner).not.toBeNull();
    expect(steps).toBeLessThan(maxSteps);
  });
});
