export type PlayerId = 'p1' | 'p2';

export type FactionId = 'plague_disciples' | 'alien_hives' | 'custom';

export type GameMode = 'ai' | 'hotseat';

export interface Vec2 {
  x: number;
  y: number;
}

export type TerrainType = 'sight_blocker' | 'cover' | 'difficult';

export interface TerrainPiece {
  id: string;
  name: string;
  type: TerrainType;
  points: Vec2[];
}

export interface SpecialRule {
  name: string;
  value?: number;
}

export interface Weapon {
  id: string;
  name: string;
  range: number; // 0 = melee only
  attacks: number;
  ap: number;
  rules: SpecialRule[];
  used?: boolean; // For Limited weapons
}

export interface ArmyUnitTemplate {
  id: string;
  name: string;
  faction: FactionId;
  size: number;
  quality: number;
  defense: number;
  cost: number;
  tough: number;
  rules: SpecialRule[];
  weapons: { weapon: Weapon; count: number }[];
}

export interface ModelState {
  id: string;
  index: number;
  x: number;
  y: number;
  baseRadius: number;
  tough: number;
  wounds: number;
  alive: boolean;
  weapons: Weapon[];
  rules: SpecialRule[];
}

export interface UnitBuffFlags {
  difficultTerrainOnce?: boolean;
  rapidRushOnce?: boolean;
  enhancedPlagueboundOnce?: boolean;
  enhancedHiveBondOnce?: boolean;
  hitAndRunOnce?: boolean;
  stealthOnce?: boolean;
  precisionDebuffOnce?: boolean;
  unpredictableTargetOnce?: boolean;
}

export interface AuraGrant {
  sourceUnitId: string;
  ruleName: string;
  targetUnitIds: string[];
}

export interface UnitState {
  id: string;
  templateId: string;
  owner: PlayerId;
  faction: FactionId;
  name: string;
  startingSize: number;
  quality: number;
  defense: number;
  cost: number;
  rules: SpecialRule[];
  models: ModelState[];
  activated: boolean;
  shaken: boolean;
  fatigued: boolean;
  movedThisRound: boolean;
  deployed: boolean;
  reserveType: 'none' | 'scout' | 'ambush';
  deployedViaAmbushThisRound: boolean;
  ambushDeferredRound?: number;
  spellTokens: number;
  spellsCastThisActivation: string[];
  versatileExpertChoice: 'none' | 'ap' | 'hit';
  unpredictableChoice: 'none' | 'ap' | 'hit';
  buffFlags: UnitBuffFlags;
  piercingGrowthTokens: number;
  piercingTargetTokens: number;
  hitAndRunUsedThisRound: boolean;
  limitedAbilitiesUsed: string[];
}

export interface ObjectiveState {
  id: string;
  label: string;
  x: number;
  y: number;
  radius: number; // 0.5" => 1" diameter marker
  owner: PlayerId | null;
}

export interface PendingMeleeState {
  chargerId: string;
  defenderId: string;
  chargerWoundsDealt: number;
  defenderWoundsDealt: number;
  chargerScourgeBonus: number;
  defenderScourgeBonus: number;
  awaitingStrikeBack: boolean;
  defenderCanStrikeFirst: boolean;
  resolved: boolean;
}

export interface PendingPushState {
  attackerUnitId: string;
  targetUnitId: string;
  roll: number;
}

export interface PendingConsolidationState {
  unitId: string;
  maxDist: number;
}

export type VisualEvent =
  | {
      id: string;
      type: 'shot';
      from: Vec2;
      to: Vec2;
      color: string;
      createdAt: number;
    }
  | {
      id: string;
      type: 'blast';
      at: Vec2;
      radius: number;
      color: string;
      createdAt: number;
    }
  | {
      id: string;
      type: 'melee';
      at: Vec2;
      color: string;
      createdAt: number;
    }
  | {
      id: string;
      type: 'spell';
      from: Vec2;
      to: Vec2;
      color: string;
      createdAt: number;
    }
  | {
      id: string;
      type: 'float_text';
      at: Vec2;
      text: string;
      color: string;
      createdAt: number;
    };

export type CombatLogCategory = 'setup' | 'movement' | 'combat' | 'morale' | 'spell' | 'ai' | 'objective' | 'system';

export interface DiceRollRecord {
  label: string;
  rolls: number[];
  target?: number;
  rerolled?: number[];
}

export interface CombatLogEntry {
  id: string;
  round: number;
  category: CombatLogCategory;
  actorUnitId?: string;
  message: string;
  details?: string[];
  dice?: DiceRollRecord[];
}

export type GamePhase =
  | 'OBJECTIVE_PLACEMENT'
  | 'DEPLOYMENT'
  | 'SCOUT_DEPLOYMENT'
  | 'AMBUSH_DEPLOYMENT'
  | 'ACTIVATION_SELECT'
  | 'UNIT_ACTION'
  | 'MELEE_STRIKEBACK_PROMPT'
  | 'CONSOLIDATION'
  | 'PUSH_PROMPT'
  | 'GAME_OVER';

export type UnitActionKind = 'hold' | 'advance' | 'rush' | 'charge';

export type UnitSubStep = 'choose_action' | 'move' | 'shoot_or_cast' | 'done';

export interface ShootingAssignment {
  targetUnitId: string;
  weaponIds: string[];
}

export interface ActiveUnitContext {
  unitId: string;
  action?: UnitActionKind;
  subStep: UnitSubStep;
  boundingUsed: boolean;
  boundingMaxDist?: number;
  castUsed: boolean;
  mendUsed: boolean;
  stealthBuffUsed: boolean;
  precisionDebuffUsed: boolean;
  piercingTargetUsed: boolean;
  shotUsed: boolean;
  chargeTargetId?: string;
  startPositions: Vec2[];
  shootingWoundsTracker: Record<string, { wounds: number; scourge: number }>;
}

export interface GameConfig {
  mode: GameMode;
  p1Name: string;
  p2Name: string;
  p1Units: ArmyUnitTemplate[];
  p2Units: ArmyUnitTemplate[];
  terrain: TerrainPiece[];
  seed?: number;
  autoPlaceObjectives?: boolean;
}

export interface GameState {
  version: 1;
  mode: GameMode;
  round: number;
  maxRounds: number;
  phase: GamePhase;
  activePlayer: PlayerId;
  deploymentWinner: PlayerId;
  firstPlayerThisRound: PlayerId;
  firstToFinishLastRound: PlayerId | null;
  p1FinishedRound: boolean;
  p2FinishedRound: boolean;
  p1Name: string;
  p2Name: string;
  units: UnitState[];
  auraGrants: AuraGrant[];
  terrain: TerrainPiece[];
  objectives: ObjectiveState[];
  totalObjectivesToPlace: number;
  activeUnit: ActiveUnitContext | null;
  pendingMelee: PendingMeleeState | null;
  pendingPush: PendingPushState | null;
  pendingConsolidation: PendingConsolidationState | null;
  winner: PlayerId | 'draw' | null;
  winReason: string | null;
  rngState: number;
  log: CombatLogEntry[];
  lastEvents: VisualEvent[];
  nextIdCounter: number;
}

export type GameAction =
  | { type: 'PLACE_OBJECTIVE'; x: number; y: number }
  | { type: 'AUTO_PLACE_OBJECTIVES' }
  | { type: 'TOGGLE_UNIT_RESERVE'; unitId: string; reserveType: 'none' | 'scout' | 'ambush' }
  | { type: 'DEPLOY_UNIT'; unitId: string; positions: Vec2[] }
  | { type: 'DEPLOY_RESERVE_UNIT'; unitId: string; positions: Vec2[] }
  | { type: 'SKIP_AMBUSH_UNIT'; unitId: string }
  | { type: 'SELECT_ACTIVATION_UNIT'; unitId: string }
  | { type: 'RECOVER_SHAKEN'; unitId: string }
  | { type: 'CHOOSE_VERSATILE_EXPERT'; choice: 'ap' | 'hit' }
  | { type: 'USE_BOUNDING'; positions: Vec2[] }
  | { type: 'SKIP_BOUNDING' }
  | { type: 'CHOOSE_UNIT_ACTION'; action: UnitActionKind; chargeTargetId?: string }
  | { type: 'COMMIT_MOVE'; positions: Vec2[] }
  | { type: 'CAST_SPELL'; spellId: string; targetIds: string[]; boostCasterIds?: string[]; counterCasterIds?: string[] }
  | { type: 'USE_MEND'; targetUnitId: string }
  | { type: 'USE_STEALTH_BUFF'; targetUnitIds: string[] }
  | { type: 'USE_PRECISION_DEBUFF'; targetUnitIds: string[] }
  | { type: 'USE_PIERCING_TARGET'; targetUnitIds: string[] }
  | { type: 'FIRE_WEAPONS'; assignments: ShootingAssignment[] }
  | { type: 'SKIP_SHOOTING' }
  | { type: 'END_ACTIVATION' }
  | { type: 'RESOLVE_STRIKE_BACK'; strikeBack: boolean }
  | { type: 'COMMIT_CONSOLIDATION'; positions: Vec2[] }
  | { type: 'SKIP_CONSOLIDATION' }
  | { type: 'RESOLVE_PUSH'; pushModelId?: string; newPos?: Vec2; skip?: boolean }
  | { type: 'APPEND_AI_LOG'; message: string; actorUnitId?: string };
