import { normalizeRuleName } from './ruleHelpers';
import type {
  ArmyUnitTemplate,
  FactionId,
  SpecialRule,
  Weapon,
} from './types';

export interface ParseArmyResult {
  faction: FactionId;
  armyName: string;
  units: ArmyUnitTemplate[];
  totalPoints: number;
  warnings: string[];
  error?: string;
}

const KNOWN_PARAMETERIZED_RULES = new Set([
  'ap',
  'blast',
  'caster',
  'caster group',
  'deadly',
  'fear',
  'impact',
  'piercing target',
  'self-destruct',
  'tough',
]);

/**
 * Splits a string by delimiter at parenthesis depth 0.
 */
export function splitTopLevel(input: string, delimiter = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === delimiter && depth === 0) {
      const piece = input.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Extracts text before the outermost trailing (...) block and the inner contents.
 */
export function extractOuterParens(input: string): { head: string; inner: string | null } {
  const trimmed = input.trim();
  if (!trimmed.endsWith(')')) {
    return { head: trimmed, inner: null };
  }
  let depth = 0;
  let openIdx = -1;
  for (let i = trimmed.length - 1; i >= 0; i--) {
    const ch = trimmed[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      depth--;
      if (depth === 0) {
        openIdx = i;
        break;
      }
    }
  }
  if (openIdx === -1) {
    return { head: trimmed, inner: null };
  }
  return {
    head: trimmed.slice(0, openIdx).trim(),
    inner: trimmed.slice(openIdx + 1, trimmed.length - 1).trim(),
  };
}

export function detectFaction(text: string, fallback: FactionId = 'custom'): FactionId {
  const lower = text.toLowerCase();
  if (
    lower.includes('plague') ||
    lower.includes('havoc') ||
    lower.includes('plaguebound')
  ) {
    return 'plague_disciples';
  }
  if (
    lower.includes('alien hives') ||
    lower.includes('hive bond') ||
    lower.includes('grunt') ||
    lower.includes('snatcher') ||
    lower.includes('synapse beast') ||
    lower.includes('shadow leaper') ||
    lower.includes('ravenous beast') ||
    lower.includes('venom beast')
  ) {
    return 'alien_hives';
  }
  return fallback;
}

function parseSingleRuleToken(token: string): SpecialRule[] {
  const cleaned = token
    .replace(/^\d+x\s+/i, '')
    .trim();
  if (!cleaned || cleaned === '-') return [];

  const { head, inner } = extractOuterParens(cleaned);
  if (inner === null) {
    return [{ name: cleaned }];
  }

  const headLower = normalizeRuleName(head);
  // Core parameterized rule like Tough(9), Caster(2), Blast(3), AP(1), Self-Destruct(4)
  if (KNOWN_PARAMETERIZED_RULES.has(headLower) && /^\d+$/.test(inner)) {
    return [{ name: head, value: parseInt(inner, 10) }];
  }

  // Upgrade wrapper like "1x Psy-Witch(Caster(2))" or "Mutant Raider Wings(Ambush, Flying)"
  // or "Combat Bike(Heavy Bike-Rifle(18\", A6, AP(1)), Fast, Tough(9))"
  const innerTokens = splitTopLevel(inner, ',');
  const results: SpecialRule[] = [];
  for (const sub of innerTokens) {
    // Skip embedded weapon descriptors inside upgrade wrappers (they have A# or ")
    if (/\bA\d+\b/i.test(sub) || /\d+\s*"/.test(sub)) {
      continue;
    }
    results.push(...parseSingleRuleToken(sub));
  }
  if (results.length === 0) {
    return [{ name: head }];
  }
  return results;
}

export function parseRuleList(raw: string): SpecialRule[] {
  const tokens = splitTopLevel(raw, ',');
  const rules: SpecialRule[] = [];
  for (const tok of tokens) {
    rules.push(...parseSingleRuleToken(tok));
  }
  // Deduplicate keeping highest value if parameterized
  const map = new Map<string, SpecialRule>();
  for (const r of rules) {
    const key = normalizeRuleName(r.name);
    const prev = map.get(key);
    if (!prev || (r.value !== undefined && (prev.value ?? 0) < r.value)) {
      map.set(key, r);
    }
  }
  return Array.from(map.values());
}

/**
 * Parses a weapon entry such as:
 *   "2x Battle Rifles (24\", A2)"
 *   "Bug-Spewer Bio-Mortar (24\", A2, Blast(3), Indirect)"
 *   "Heavy Rifle (18\", A2, AP(1))"
 */
export function parseWeaponEntry(
  rawEntry: string,
  unitIdx: number,
  weaponIdx: number,
): { weapon: Weapon; count: number } | null {
  const trimmed = rawEntry.trim();
  if (!trimmed) return null;

  let count = 1;
  let body = trimmed;
  const countMatch = body.match(/^(\d+)x\s+(.+)$/i);
  if (countMatch) {
    count = parseInt(countMatch[1], 10);
    body = countMatch[2].trim();
  }

  const { head, inner } = extractOuterParens(body);
  if (inner === null) {
    return null;
  }

  // Must contain an attacks token like A2, A6, A12 inside stats
  const statTokens = splitTopLevel(inner, ',');
  let range = 0;
  let attacks = 0;
  let ap = 0;
  const rules: SpecialRule[] = [];
  let hasAttackStat = false;

  for (const tok of statTokens) {
    const t = tok.trim();
    const rngMatch = t.match(/^(\d+)\s*(?:"|''|in)?$/i);
    if (rngMatch && t.includes('"')) {
      range = parseInt(rngMatch[1], 10);
      continue;
    }
    const atkMatch = t.match(/^A(\d+)$/i);
    if (atkMatch) {
      attacks = parseInt(atkMatch[1], 10);
      hasAttackStat = true;
      continue;
    }
    const apMatch = t.match(/^AP\((\d+)\)$/i);
    if (apMatch) {
      ap = parseInt(apMatch[1], 10);
      rules.push({ name: 'AP', value: ap });
      continue;
    }
    rules.push(...parseSingleRuleToken(t));
  }

  if (!hasAttackStat) {
    return null;
  }

  return {
    count,
    weapon: {
      id: `w_${unitIdx}_${weaponIdx}_${head.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      name: head,
      range,
      attacks,
      ap,
      rules,
    },
  };
}

function parseWeaponLine(
  line: string,
  unitIdx: number,
  startWeaponIdx: number,
): { items: { weapon: Weapon; count: number }[]; leftoverRules: SpecialRule[] } {
  const items: { weapon: Weapon; count: number }[] = [];
  const leftoverRules: SpecialRule[] = [];
  const entries = splitTopLevel(line, ',');
  let idx = startWeaponIdx;
  for (const entry of entries) {
    const parsed = parseWeaponEntry(entry, unitIdx, idx);
    if (parsed) {
      items.push(parsed);
      idx++;
    } else {
      // Check if it's an upgrade like "Combat Bike (Heavy Bike-Rifle (18\", A6, AP(1)), Fast, Tough(9))"
      const { inner } = extractOuterParens(entry.replace(/^\d+x\s+/i, ''));
      if (inner && /\bA\d+\b/i.test(inner)) {
        const subTokens = splitTopLevel(inner, ',');
        for (const sub of subTokens) {
          const subW = parseWeaponEntry(sub, unitIdx, idx);
          if (subW) {
            items.push(subW);
            idx++;
          } else {
            leftoverRules.push(...parseSingleRuleToken(sub));
          }
        }
      } else {
        leftoverRules.push(...parseSingleRuleToken(entry));
      }
    }
  }
  return { items, leftoverRules };
}

function normalizeJsonUnits(data: unknown, fallbackFaction: FactionId): ParseArmyResult {
  const rawObj = data as {
    name?: string;
    armyName?: string;
    faction?: FactionId;
    units?: unknown[];
  };
  const arr = Array.isArray(data) ? data : Array.isArray(rawObj?.units) ? rawObj.units : null;
  if (!arr) {
    return {
      faction: fallbackFaction,
      armyName: 'Import JSON',
      units: [],
      totalPoints: 0,
      warnings: [],
      error: 'Format JSON non reconnu : tableau "units" manquant.',
    };
  }

  const units: ArmyUnitTemplate[] = [];
  const warnings: string[] = [];

  arr.forEach((rawUnit, uIdx) => {
    const u = rawUnit as Record<string, unknown>;
    const name = String(u.name ?? `Unité ${uIdx + 1}`);
    const size = Math.max(1, Number(u.size ?? u.startingSize ?? 1));
    const quality = Math.min(6, Math.max(2, Number(u.quality ?? 4)));
    const defense = Math.min(6, Math.max(2, Number(u.defense ?? 4)));
    const cost = Number(u.cost ?? 0);

    const rules: SpecialRule[] = Array.isArray(u.rules)
      ? u.rules.map((r) =>
          typeof r === 'string'
            ? parseSingleRuleToken(r)[0] ?? { name: r }
            : { name: String((r as SpecialRule).name), value: (r as SpecialRule).value },
        )
      : [];

    let tough = Number(u.tough ?? 0);
    if (!tough) {
      const tRule = rules.find((r) => normalizeRuleName(r.name) === 'tough');
      tough = tRule?.value ?? 1;
    }
    if (!rules.some((r) => normalizeRuleName(r.name) === 'tough') && tough > 1) {
      rules.push({ name: 'Tough', value: tough });
    }

    const weaponsRaw = Array.isArray(u.weapons) ? u.weapons : [];
    const weapons: { weapon: Weapon; count: number }[] = [];
    weaponsRaw.forEach((rw, wIdx) => {
      const obj = rw as Record<string, unknown>;
      const wInner = (obj.weapon as Record<string, unknown>) ?? obj;
      const count = Math.max(1, Number(obj.count ?? 1));
      const ap = Number(wInner.ap ?? 0);
      const wRules: SpecialRule[] = Array.isArray(wInner.rules)
        ? wInner.rules.map((r) =>
            typeof r === 'string'
              ? parseSingleRuleToken(r)[0] ?? { name: r }
              : { name: String((r as SpecialRule).name), value: (r as SpecialRule).value },
          )
        : [];
      if (ap > 0 && !wRules.some((r) => normalizeRuleName(r.name) === 'ap')) {
        wRules.push({ name: 'AP', value: ap });
      }
      weapons.push({
        count,
        weapon: {
          id: String(wInner.id ?? `jw_${uIdx}_${wIdx}`),
          name: String(wInner.name ?? 'Weapon'),
          range: Number(wInner.range ?? 0),
          attacks: Math.max(1, Number(wInner.attacks ?? 1)),
          ap,
          rules: wRules,
        },
      });
    });

    const faction = (u.faction as FactionId) ?? detectFaction(`${name} ${rules.map((r) => r.name).join(' ')}`, fallbackFaction);
    units.push({
      id: String(u.id ?? `unit_tpl_${uIdx}`),
      name,
      faction,
      size,
      quality,
      defense,
      cost,
      tough,
      rules,
      weapons,
    });
  });

  if (units.length === 0) {
    warnings.push('Aucune unité trouvée dans le JSON.');
  }

  const detectedFaction =
    (rawObj?.faction as FactionId) ??
    (units[0]?.faction && units[0].faction !== 'custom' ? units[0].faction : fallbackFaction);

  return {
    faction: detectedFaction,
    armyName: String(rawObj?.armyName ?? rawObj?.name ?? 'Liste JSON'),
    units,
    totalPoints: units.reduce((acc, u) => acc + u.cost, 0),
    warnings,
  };
}

export function parseArmyInput(raw: string, fallbackFaction: FactionId = 'custom'): ParseArmyResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      faction: fallbackFaction,
      armyName: 'Liste vide',
      units: [],
      totalPoints: 0,
      warnings: [],
      error: "Veuillez coller une liste Army Forge ou un JSON valide.",
    };
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return normalizeJsonUnits(parsed, fallbackFaction);
    } catch (e) {
      return {
        faction: fallbackFaction,
        armyName: 'Erreur JSON',
        units: [],
        totalPoints: 0,
        warnings: [],
        error: `JSON invalide : ${(e as Error).message}`,
      };
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let armyName = 'Liste Importée';
  let faction = detectFaction(trimmed, fallbackFaction);
  const warnings: string[] = [];
  const units: ArmyUnitTemplate[] = [];

  let current: ArmyUnitTemplate | null = null;
  let weaponCounter = 0;

  const finalizeCurrent = () => {
    if (!current) return;
    const tRule = current.rules.find((r) => normalizeRuleName(r.name) === 'tough');
    if (tRule?.value) {
      current.tough = tRule.value;
    } else if (current.tough <= 1) {
      current.tough = 1;
    }
    if (current.weapons.length === 0) {
      warnings.push(`${current.name} n'a aucune arme détectée — Strike (A1) ajouté par défaut.`);
      current.weapons.push({
        count: current.size,
        weapon: {
          id: `w_default_${units.length}`,
          name: 'Strike',
          range: 0,
          attacks: 1,
          ap: 0,
          rules: [],
        },
      });
    }
    units.push(current);
    current = null;
    weaponCounter = 0;
  };

  for (const line of lines) {
    // Header line: ++ Faction (v3.6.1) [GFF 400pts] ++
    if (line.startsWith('++') && line.endsWith('++')) {
      const inner = line.replace(/^\+\+|\+\+$/g, '').trim();
      armyName = inner.replace(/\[.*?\]/g, '').trim() || armyName;
      faction = detectFaction(inner, faction);
      continue;
    }
    // Skip Army Forge share link or section comments
    if (/^https?:\/\//i.test(line) || line.startsWith('//') || line.startsWith('---')) {
      continue;
    }

    // Match Unit Header:
    // e.g. "Plague Cultist Champion [1] Q5+ D5+ | 200pts | Hero, Plaguebound, Tough(9)"
    // or   "Plague Cultist Champion [1] - 200pts"
    const unitHeaderFull = line.match(
      /^(.+?)\s*\[(\d+)\]\s*(?:Q(?:ua)?\s*(\d)\+?\s*[/|,\s]*D(?:ef)?\s*(\d)\+?)?(?:\s*\|\s*(\d+)\s*pts?)?(?:\s*\|\s*(.+))?$/i,
    );
    const unitHeaderDash = line.match(
      /^(.+?)\s*\[(\d+)\]\s*-\s*(\d+)\s*pts?$/i,
    );

    if (unitHeaderFull && (unitHeaderFull[3] || unitHeaderFull[5] || unitHeaderDash)) {
      finalizeCurrent();
      const m = unitHeaderDash && !unitHeaderFull[3] ? unitHeaderDash : unitHeaderFull;
      const name = m[1].trim();
      const size = parseInt(m[2], 10);
      const qua = unitHeaderFull[3] ? parseInt(unitHeaderFull[3], 10) : 4;
      const def = unitHeaderFull[4] ? parseInt(unitHeaderFull[4], 10) : 4;
      const cost = unitHeaderFull[5]
        ? parseInt(unitHeaderFull[5], 10)
        : unitHeaderDash
          ? parseInt(unitHeaderDash[3], 10)
          : 0;
      const rawRules = unitHeaderFull[6] ?? '';
      const rules = rawRules ? parseRuleList(rawRules) : [];
      const uFaction = faction !== 'custom' ? faction : detectFaction(`${name} ${rawRules}`, 'custom');

      current = {
        id: `tpl_${units.length}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        name,
        faction: uFaction,
        size,
        quality: qua,
        defense: def,
        cost,
        tough: 1,
        rules,
        weapons: [],
      };
      continue;
    }

    if (!current) continue;

    // Match "Quality 5+ Defense 5+ Tough 3"
    const quaDefLine = line.match(/Quality\s+(\d)\+\s+Defense\s+(\d)\+(?:\s+Tough\s+(\d+))?/i);
    if (quaDefLine) {
      current.quality = parseInt(quaDefLine[1], 10);
      current.defense = parseInt(quaDefLine[2], 10);
      if (quaDefLine[3]) {
        current.tough = parseInt(quaDefLine[3], 10);
      }
      continue;
    }

    // Try parsing as weapons line
    const { items, leftoverRules } = parseWeaponLine(line, units.length, weaponCounter);
    if (items.length > 0) {
      current.weapons.push(...items);
      weaponCounter += items.length;
      if (leftoverRules.length > 0) {
        for (const lr of leftoverRules) {
          if (!current.rules.some((r) => normalizeRuleName(r.name) === normalizeRuleName(lr.name))) {
            current.rules.push(lr);
          }
        }
      }
    } else {
      // Treat as special rules line
      const extraRules = parseRuleList(line);
      for (const er of extraRules) {
        const existingIdx = current.rules.findIndex(
          (r) => normalizeRuleName(r.name) === normalizeRuleName(er.name),
        );
        if (existingIdx === -1) {
          current.rules.push(er);
        } else if (er.value !== undefined) {
          current.rules[existingIdx] = er;
        }
      }
    }
  }

  finalizeCurrent();

  if (units.length === 0) {
    return {
      faction,
      armyName,
      units: [],
      totalPoints: 0,
      warnings,
      error: "Aucune unité valide n'a pu être extraite. Vérifiez le format Army Forge (ex: Nom [1] Q4+ D4+ | 100pts | Règles).",
    };
  }

  return {
    faction,
    armyName,
    units,
    totalPoints: units.reduce((acc, u) => acc + u.cost, 0),
    warnings,
  };
}
