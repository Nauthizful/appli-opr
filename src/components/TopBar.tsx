import React from 'react';
import {
  BookOpen,
  Grid,
  PlusCircle,
  RotateCcw,
  Target,
  Undo2,
} from 'lucide-react';
import type { GameState } from '../engine/types';
import type { UserPrefs } from '../utils/storage';

interface TopBarProps {
  state: GameState;
  canUndo: boolean;
  prefs: UserPrefs;
  onUndo: () => void;
  onToggleGrid: () => void;
  onChangeAiSpeed: (speed: UserPrefs['aiSpeed']) => void;
  onOpenRules: () => void;
  onOpenSetup: () => void;
  onRestartSameLists: () => void;
}

const PHASE_LABELS: Record<GameState['phase'], string> = {
  OBJECTIVE_PLACEMENT: 'Placement des Objectifs',
  DEPLOYMENT: 'Déploiement',
  SCOUT_DEPLOYMENT: 'Déploiement Scout',
  AMBUSH_DEPLOYMENT: 'Déploiement Ambush',
  ACTIVATION_SELECT: 'Choix d’Unité',
  UNIT_ACTION: 'Activation en cours',
  MELEE_STRIKEBACK_PROMPT: 'Riposte en Mêlée',
  CONSOLIDATION: 'Consolidation (3")',
  PUSH_PROMPT: 'Pushing (2")',
  GAME_OVER: 'Partie Terminée',
};

export const TopBar: React.FC<TopBarProps> = ({
  state,
  canUndo,
  prefs,
  onUndo,
  onToggleGrid,
  onChangeAiSpeed,
  onOpenRules,
  onOpenSetup,
  onRestartSameLists,
}) => {
  const p1Objs = state.objectives.filter((o) => o.owner === 'p1').length;
  const p2Objs = state.objectives.filter((o) => o.owner === 'p2').length;
  const neutralObjs = state.objectives.filter((o) => o.owner === null).length;

  return (
    <header className="h-13 shrink-0 bg-slate-900 border-b border-slate-800 px-4 flex items-center justify-between gap-4">
      {/* Brand + Round */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-amber-400 font-black text-xs">
            GFF
          </div>
          <div className="leading-tight hidden sm:block">
            <div className="text-xs font-bold text-slate-100">Grimdark Future Firefight</div>
            <div className="text-[10px] text-slate-400">v3.6.1 • {state.mode === 'ai' ? '1v1 vs IA' : 'Hotseat 2J'}</div>
          </div>
        </div>

        <div className="h-6 w-px bg-slate-800" />

        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-md bg-slate-950 border border-slate-700 text-xs font-bold text-amber-300">
            Round {state.round}/{state.maxRounds}
          </span>
          <span className="px-2.5 py-1 rounded-md bg-slate-800 text-xs font-medium text-slate-200">
            {PHASE_LABELS[state.phase]}
          </span>
          <span
            className={`px-2 py-1 rounded-md text-xs font-bold ${
              state.activePlayer === 'p1'
                ? 'bg-lime-500/20 text-lime-300 border border-lime-500/40'
                : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
            }`}
          >
            Tour : {state.activePlayer === 'p1' ? state.p1Name : state.p2Name}
          </span>
        </div>
      </div>

      {/* Objective Scoreboard */}
      <div className="hidden md:flex items-center gap-3 bg-slate-950/90 border border-slate-800 rounded-lg px-3 py-1 text-xs">
        <Target className="w-3.5 h-3.5 text-amber-400" />
        <span className="text-lime-400 font-bold">
          {state.p1Name} : {p1Objs}
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-amber-300 font-medium">Neutres : {neutralObjs}</span>
        <span className="text-slate-600">|</span>
        <span className="text-sky-400 font-bold">
          {state.p2Name} : {p2Objs}
        </span>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-1.5">
        {state.mode === 'ai' && (
          <select
            value={prefs.aiSpeed}
            onChange={(e) => onChangeAiSpeed(e.target.value as UserPrefs['aiSpeed'])}
            className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-300"
            title="Vitesse de l'IA"
          >
            <option value="normal">IA : Normale</option>
            <option value="fast">IA : Rapide</option>
            <option value="instant">IA : Instant</option>
          </select>
        )}

        <button
          type="button"
          onClick={onToggleGrid}
          className={`p-1.5 rounded-lg border text-xs transition ${
            prefs.showGrid
              ? 'bg-slate-800 border-slate-600 text-slate-100'
              : 'bg-slate-950 border-slate-800 text-slate-500'
          }`}
          title="Afficher/Masquer la grille 1&quot;/6&quot;"
        >
          <Grid className="w-4 h-4" />
        </button>

        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1"
          title="Annuler la dernière action (Ctrl+Z)"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Annuler</span>
        </button>

        <button
          type="button"
          onClick={onOpenRules}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1"
          title="Référence des règles GFF v3.6.1"
        >
          <BookOpen className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden lg:inline">Règles</span>
        </button>

        <button
          type="button"
          onClick={onRestartSameLists}
          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
          title="Recommencer avec les mêmes listes"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onOpenSetup}
          className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          <span>Nouvelle / Import</span>
        </button>
      </div>
    </header>
  );
};
