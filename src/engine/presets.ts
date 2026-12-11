import { nextFloat } from './rng';
import type { TerrainPiece } from './types';

export interface ArmyPreset {
  id: string;
  label: string;
  faction: 'plague_disciples' | 'alien_hives';
  points: number;
  description: string;
  rawText: string;
}

export const ARMY_PRESETS: ArmyPreset[] = [
  {
    id: 'plague_default_400',
    label: 'Plague Disciples — Ost Purulent (400 pts)',
    faction: 'plague_disciples',
    points: 400,
    description: 'Champion Psy-Witch (Caster 2), 3x Zombies (Bane), Havoc Brother & Mutated Cultist.',
    rawText: `++ Plague Disciples — Ost Purulent (v3.6.1) [GFF 400pts] ++

Plague Cultist Champion [1] Q5+ D5+ | 200pts | Hero, Plaguebound, Tough(9), 1x Psy-Witch(Caster(2))
Shredder Pistol (9", A2, Rending, Assault), Hand Weapon (A6)

Plague Zombies [3] Q5+ D6+ | 95pts | Fearless, Plaguebound, Slow, Tough(3)
3x Infected Claws (A2, Bane)

Plague Havoc Brother [1] Q3+ D3+ | 65pts | Plaguebound, Tough(3)
Heavy Rifle (18", A2, AP(1)), Strike (A2)

Plague Mutated Cultist [1] Q5+ D6+ | 40pts | Plaguebound, Tough(3), Unpredictable Fighter
Mutated Claws (A2, AP(1), Surge)`,
  },
  {
    id: 'plague_vanguard_400',
    label: 'Plague Disciples — Avant-Garde Vérolée (400 pts)',
    faction: 'plague_disciples',
    points: 400,
    description: 'Cultist Champion tir rapide, Chosen Havoc (Versatile Expert, Flamer), 3x Cultists & Mutated Brother (Ambush, Flying).',
    rawText: `++ Plague Disciples — Avant-Garde Vérolée (v3.6.1) [GFF 400pts] ++

Plague Cultist Champion [1] Q5+ D5+ | 105pts | Hero, Plaguebound, Tough(9)
Burst Battle Rifle (24", A6), Hand Weapon (A2)

Plague Chosen Havoc Brother [1] Q3+ D3+ | 105pts | Plaguebound, Tough(3), Versatile Expert
Flamer (12", A2, Blast(3), Reliable), Strike (A2)

Plague Cultists [3] Q5+ D5+ | 115pts | Plaguebound, Tough(3)
2x Battle Rifles (24", A2), 1x Grenade Launcher (24", A2, Blast(3)), 3x Strikes (A2)

Plague Mutated Brother [1] Q3+ D4+ | 75pts | Plaguebound, Tough(3), Unpredictable Fighter, 1x Mutant Raider Wings(Ambush, Flying)
Mutated Claws (A2, AP(1), Surge)`,
  },
  {
    id: 'alien_default_400',
    label: 'Alien Hives — Essaim Prédateur (400 pts)',
    faction: 'alien_hives',
    points: 400,
    description: 'Grunt Veteran (Plasma), 3x Assault Grunts, 2x Soul-Snatchers (Scout, Caster 1) & Support Grunt (Indirect, Blast 3).',
    rawText: `++ Alien Hives — Essaim Prédateur (v3.6.1) [GFF 400pts] ++

Grunt Veteran [1] Q5+ D5+ | 95pts | Hero, Hive Bond, Strider, Tough(9)
Plasma-Shooter (12", A2, AP(2), Assault), Claws (A6)

Assault Grunts [3] Q5+ D5+ | 80pts | Hive Bond, Strider, Tough(3)
3x Toxin Claws (A2, Bane)

Soul-Snatcher [1] Q3+ D4+ | 90pts | Hive Bond, Scout, Strider, Tough(3), 1x Mind Snatcher(Caster(1))
Serrated Claws (A2, AP(2))

Support Grunt [1] Q5+ D5+ | 70pts | Hive Bond, Relentless, Strider, Tough(3)
Bug-Spewer Bio-Mortar (24", A2, Blast(3), Indirect), Claws (A2)

Soul-Snatcher [1] Q3+ D4+ | 65pts | Hive Bond, Scout, Strider, Tough(3)
Serrated Claws (A2, AP(2))`,
  },
  {
    id: 'alien_synapse_400',
    label: 'Alien Hives — Synapse & Embuscade (400 pts)',
    faction: 'alien_hives',
    points: 400,
    description: 'Synapse Beast (Caster Group 1), Ravenous Beast (Ambush, Blast 3) & Grunt Veteran Ailé (Flying).',
    rawText: `++ Alien Hives — Synapse & Embuscade (v3.6.1) [GFF 400pts] ++

Synapse Beast [1] Q4+ D4+ | 165pts | Caster Group(1), Hive Bond, Spell Resistance, Tough(9)
Synaptic Psy-Blast (24", A2, Blast(3)), Neural Claws (A2, Unstoppable)

Ravenous Beast [1] Q4+ D4+ | 135pts | Ambush, Hive Bond, Strider, Tough(9)
Dual Smashing Claws (A2, AP(1), Blast(3))

Grunt Veteran [1] Q5+ D5+ | 100pts | Hero, Hive Bond, Strider, Tough(9), 1x Wings(Flying)
Spike-Shooter (12", A2, Assault), Claws (A6)`,
  },
  {
    id: 'alien_venom_400',
    label: 'Alien Hives — Venin & Ombres (400 pts)',
    faction: 'alien_hives',
    points: 400,
    description: 'Shadow Leaper (Scout, Stealth), Venom Beast (Regeneration) & Grunt Veteran.',
    rawText: `++ Alien Hives — Venin & Ombres (v3.6.1) [GFF 400pts] ++

Shadow Leaper [1] Q3+ D4+ | 185pts | Hive Bond, Scout, Stealth, Strider, Tough(9)
Dual Smashing Claws (A2, AP(1), Blast(3))

Venom Beast [1] Q4+ D4+ | 130pts | Hive Bond, Regeneration, Tough(9)
Heavy Toxin Whip-Limbs (A6, Bane)

Grunt Veteran [1] Q5+ D5+ | 85pts | Hero, Hive Bond, Strider, Tough(9)
Spike-Shooter (12", A2, Assault), Claws (A6)`,
  },
];

export interface MapPreset {
  id: string;
  label: string;
  description: string;
  terrain: TerrainPiece[];
}

export const MAP_PRESETS: MapPreset[] = [
  {
    id: 'ruined_outpost',
    label: 'Avant-Poste en Ruines',
    description: 'Équilibre tactique : bastions bloquants centraux, cratères à couvert et marécages toxiques.',
    terrain: [
      {
        id: 't1',
        name: 'Monolithe Brisé',
        type: 'sight_blocker',
        points: [
          { x: 21, y: 21 },
          { x: 27, y: 21 },
          { x: 27, y: 26 },
          { x: 21, y: 26 },
        ],
      },
      {
        id: 't2',
        name: 'Bastion Ouest',
        type: 'sight_blocker',
        points: [
          { x: 8, y: 17 },
          { x: 14, y: 17 },
          { x: 15, y: 22 },
          { x: 9, y: 23 },
        ],
      },
      {
        id: 't3',
        name: 'Bastion Est',
        type: 'sight_blocker',
        points: [
          { x: 33, y: 25 },
          { x: 39, y: 24 },
          { x: 40, y: 30 },
          { x: 34, y: 31 },
        ],
      },
      {
        id: 't4',
        name: 'Tour Effondrée Nord',
        type: 'sight_blocker',
        points: [
          { x: 29, y: 12 },
          { x: 34, y: 12 },
          { x: 34, y: 16 },
          { x: 29, y: 16 },
        ],
      },
      {
        id: 't5',
        name: 'Tour Effondrée Sud',
        type: 'sight_blocker',
        points: [
          { x: 14, y: 32 },
          { x: 19, y: 32 },
          { x: 19, y: 36 },
          { x: 14, y: 36 },
        ],
      },
      {
        id: 't6',
        name: 'Cratère Central Ouest',
        type: 'cover',
        points: [
          { x: 11, y: 25 },
          { x: 17, y: 25 },
          { x: 18, y: 30 },
          { x: 12, y: 30 },
        ],
      },
      {
        id: 't7',
        name: 'Cratère Central Est',
        type: 'cover',
        points: [
          { x: 30, y: 18 },
          { x: 36, y: 18 },
          { x: 37, y: 23 },
          { x: 31, y: 23 },
        ],
      },
      {
        id: 't8',
        name: 'Barricades Nord',
        type: 'cover',
        points: [
          { x: 14, y: 11 },
          { x: 22, y: 11 },
          { x: 22, y: 14.5 },
          { x: 14, y: 14.5 },
        ],
      },
      {
        id: 't9',
        name: 'Barricades Sud',
        type: 'cover',
        points: [
          { x: 26, y: 33.5 },
          { x: 34, y: 33.5 },
          { x: 34, y: 37 },
          { x: 26, y: 37 },
        ],
      },
      {
        id: 't10',
        name: 'Forêt de Spores Ouest',
        type: 'difficult',
        points: [
          { x: 3, y: 24 },
          { x: 8.5, y: 24 },
          { x: 9, y: 31 },
          { x: 3, y: 30 },
        ],
      },
      {
        id: 't11',
        name: 'Fosse Acide Est',
        type: 'difficult',
        points: [
          { x: 39, y: 17 },
          { x: 45, y: 17 },
          { x: 45, y: 23 },
          { x: 40, y: 23 },
        ],
      },
      {
        id: 't12',
        name: 'Marais Central',
        type: 'difficult',
        points: [
          { x: 20, y: 28 },
          { x: 25, y: 28 },
          { x: 25, y: 32 },
          { x: 20, y: 32 },
        ],
      },
    ],
  },
  {
    id: 'toxic_sump',
    label: 'Puisard Industriel Toxique',
    description: 'Couloirs de tir serrés, cuves bloquantes et larges zones de boues difficiles.',
    terrain: [
      {
        id: 's1',
        name: 'Cuve Principale',
        type: 'sight_blocker',
        points: [
          { x: 20, y: 20 },
          { x: 28, y: 20 },
          { x: 28, y: 28 },
          { x: 20, y: 28 },
        ],
      },
      {
        id: 's2',
        name: 'Silo Nord-Ouest',
        type: 'sight_blocker',
        points: [
          { x: 9, y: 14 },
          { x: 15, y: 14 },
          { x: 15, y: 20 },
          { x: 9, y: 20 },
        ],
      },
      {
        id: 's3',
        name: 'Silo Sud-Est',
        type: 'sight_blocker',
        points: [
          { x: 33, y: 28 },
          { x: 39, y: 28 },
          { x: 39, y: 34 },
          { x: 33, y: 34 },
        ],
      },
      {
        id: 's4',
        name: 'Décombres Ouest',
        type: 'cover',
        points: [
          { x: 6, y: 24 },
          { x: 13, y: 24 },
          { x: 13, y: 31 },
          { x: 6, y: 31 },
        ],
      },
      {
        id: 's5',
        name: 'Décombres Est',
        type: 'cover',
        points: [
          { x: 35, y: 17 },
          { x: 42, y: 17 },
          { x: 42, y: 24 },
          { x: 35, y: 24 },
        ],
      },
      {
        id: 's6',
        name: 'Tranchée Nord',
        type: 'cover',
        points: [
          { x: 22, y: 11 },
          { x: 30, y: 11 },
          { x: 30, y: 15 },
          { x: 22, y: 15 },
        ],
      },
      {
        id: 's7',
        name: 'Tranchée Sud',
        type: 'cover',
        points: [
          { x: 18, y: 33 },
          { x: 26, y: 33 },
          { x: 26, y: 37 },
          { x: 18, y: 37 },
        ],
      },
      {
        id: 's8',
        name: 'Bassin Toxique Ouest',
        type: 'difficult',
        points: [
          { x: 13, y: 21 },
          { x: 19, y: 21 },
          { x: 19, y: 27 },
          { x: 13, y: 27 },
        ],
      },
      {
        id: 's9',
        name: 'Bassin Toxique Est',
        type: 'difficult',
        points: [
          { x: 29, y: 21 },
          { x: 35, y: 21 },
          { x: 35, y: 27 },
          { x: 29, y: 27 },
        ],
      },
      {
        id: 's10',
        name: 'Boue Périphérique Sud',
        type: 'difficult',
        points: [
          { x: 8, y: 33 },
          { x: 14, y: 33 },
          { x: 14, y: 38 },
          { x: 8, y: 38 },
        ],
      },
    ],
  },
  {
    id: 'canyon_crossfire',
    label: 'Canyon de Tirs Croisés',
    description: 'Deux grands couloirs latéraux et couverts abondants au centre.',
    terrain: [
      {
        id: 'c1',
        name: 'Arche Rocheuse Ouest',
        type: 'sight_blocker',
        points: [
          { x: 12, y: 20 },
          { x: 18, y: 19 },
          { x: 18, y: 29 },
          { x: 12, y: 28 },
        ],
      },
      {
        id: 'c2',
        name: 'Arche Rocheuse Est',
        type: 'sight_blocker',
        points: [
          { x: 30, y: 19 },
          { x: 36, y: 20 },
          { x: 36, y: 28 },
          { x: 30, y: 29 },
        ],
      },
      {
        id: 'c3',
        name: 'Éboulis Central',
        type: 'cover',
        points: [
          { x: 21, y: 21 },
          { x: 27, y: 21 },
          { x: 27, y: 27 },
          { x: 21, y: 27 },
        ],
      },
      {
        id: 'c4',
        name: 'Rochers Flanc Ouest',
        type: 'cover',
        points: [
          { x: 4, y: 21 },
          { x: 9, y: 21 },
          { x: 9, y: 27 },
          { x: 4, y: 27 },
        ],
      },
      {
        id: 'c5',
        name: 'Rochers Flanc Est',
        type: 'cover',
        points: [
          { x: 39, y: 21 },
          { x: 44, y: 21 },
          { x: 44, y: 27 },
          { x: 39, y: 27 },
        ],
      },
      {
        id: 'c6',
        name: 'Épave Nord',
        type: 'sight_blocker',
        points: [
          { x: 21, y: 13 },
          { x: 27, y: 13 },
          { x: 27, y: 17 },
          { x: 21, y: 17 },
        ],
      },
      {
        id: 'c7',
        name: 'Épave Sud',
        type: 'sight_blocker',
        points: [
          { x: 21, y: 31 },
          { x: 27, y: 31 },
          { x: 27, y: 35 },
          { x: 21, y: 35 },
        ],
      },
      {
        id: 'c8',
        name: 'Graviers Instables Nord',
        type: 'difficult',
        points: [
          { x: 10, y: 13 },
          { x: 16, y: 13 },
          { x: 16, y: 17 },
          { x: 10, y: 17 },
        ],
      },
      {
        id: 'c9',
        name: 'Graviers Instables Sud',
        type: 'difficult',
        points: [
          { x: 32, y: 31 },
          { x: 38, y: 31 },
          { x: 38, y: 35 },
          { x: 32, y: 35 },
        ],
      },
    ],
  },
];

export function generateRandomTerrain(seed: number): { terrain: TerrainPiece[]; nextRngState: number } {
  let rng = seed >>> 0 || 123456;
  const pieces: TerrainPiece[] = [];
  const centers: { x: number; y: number; r: number }[] = [];

  const types: TerrainPiece['type'][] = [
    'sight_blocker',
    'sight_blocker',
    'sight_blocker',
    'sight_blocker',
    'cover',
    'cover',
    'cover',
    'cover',
    'cover',
    'difficult',
    'difficult',
    'difficult',
    'difficult',
  ];

  const namesByType: Record<TerrainPiece['type'], string[]> = {
    sight_blocker: ['Ruine Murée', 'Monolithe', 'Conteneur Blindé', 'Pilier Effondré'],
    cover: ['Cratère', 'Barricade', 'Zone de Débris', 'Taillis Dense'],
    difficult: ['Marécage Toxique', 'Fosse Acide', 'Éboulis Instables', 'Végétation Alien'],
  };

  for (let i = 0; i < types.length; i++) {
    const type = types[i];
    let placed = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      let fx: number;
      let fy: number;
      let fw: number;
      let fh: number;
      [fx, rng] = nextFloat(rng);
      [fy, rng] = nextFloat(rng);
      [fw, rng] = nextFloat(rng);
      [fh, rng] = nextFloat(rng);

      const cx = 6 + fx * 36;
      const cy = 9 + fy * 30;
      const w = 3.5 + fw * 3.5;
      const h = 3.5 + fh * 3.5;
      const r = Math.hypot(w / 2, h / 2) + 1.8;

      const overlaps = centers.some((c) => Math.hypot(c.x - cx, c.y - cy) < c.r + r);
      if (!overlaps) {
        centers.push({ x: cx, y: cy, r });
        const hw = w / 2;
        const hh = h / 2;
        const nList = namesByType[type];
        pieces.push({
          id: `rand_t_${i}`,
          name: `${nList[i % nList.length]} #${i + 1}`,
          type,
          points: [
            { x: Number((cx - hw).toFixed(1)), y: Number((cy - hh).toFixed(1)) },
            { x: Number((cx + hw).toFixed(1)), y: Number((cy - hh).toFixed(1)) },
            { x: Number((cx + hw).toFixed(1)), y: Number((cy + hh).toFixed(1)) },
            { x: Number((cx - hw).toFixed(1)), y: Number((cy + hh).toFixed(1)) },
          ],
        });
        placed = true;
        break;
      }
    }
    if (!placed) continue;
  }

  return { terrain: pieces, nextRngState: rng };
}
