import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Map,
  Play,
  Save,
  Shuffle,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { parseArmyInput } from '../engine/parser';
import { ARMY_PRESETS, generateRandomTerrain, MAP_PRESETS } from '../engine/presets';
import { formatRule } from '../engine/ruleHelpers';
import type { GameConfig, GameMode, TerrainPiece } from '../engine/types';
import {
  deleteSavedList,
  loadSavedLists,
  saveArmyList,
  type SavedArmyList,
} from '../utils/storage';

interface ArmySetupModalProps {
  isOpen: boolean;
  canClose: boolean;
  onClose: () => void;
  onStartGame: (config: GameConfig) => void;
}

export const ArmySetupModal: React.FC<ArmySetupModalProps> = ({
  isOpen,
  canClose,
  onClose,
  onStartGame,
}) => {
  const defaultP1 = ARMY_PRESETS.find((p) => p.id === 'plague_default_400')!;
  const defaultP2 = ARMY_PRESETS.find((p) => p.id === 'alien_default_400')!;

  const [mode, setMode] = useState<GameMode>('ai');
  const [p1Text, setP1Text] = useState(defaultP1.rawText);
  const [p2Text, setP2Text] = useState(defaultP2.rawText);
  const [p1Name, setP1Name] = useState('Plague Disciples');
  const [p2Name, setP2Name] = useState('Alien Hives (IA)');

  const [mapPresetId, setMapPresetId] = useState<string>(MAP_PRESETS[0].id);
  const [randomTerrain, setRandomTerrain] = useState<TerrainPiece[] | null>(null);
  const [autoPlaceObjectives, setAutoPlaceObjectives] = useState(true);
  const [savedLists, setSavedLists] = useState<SavedArmyList[]>(() => loadSavedLists());

  const parsedP1 = useMemo(() => parseArmyInput(p1Text, 'plague_disciples'), [p1Text]);
  const parsedP2 = useMemo(() => parseArmyInput(p2Text, 'alien_hives'), [p2Text]);

  if (!isOpen) return null;

  const canLaunch =
    !parsedP1.error &&
    !parsedP2.error &&
    parsedP1.units.length > 0 &&
    parsedP2.units.length > 0;

  const selectedTerrain: TerrainPiece[] =
    mapPresetId === 'random' && randomTerrain
      ? randomTerrain
      : MAP_PRESETS.find((m) => m.id === mapPresetId)?.terrain ?? MAP_PRESETS[0].terrain;

  const handleLaunch = () => {
    if (!canLaunch) return;
    onStartGame({
      mode,
      p1Name: p1Name.trim() || parsedP1.armyName,
      p2Name: p2Name.trim() || parsedP2.armyName,
      p1Units: parsedP1.units,
      p2Units: parsedP2.units,
      terrain: selectedTerrain,
      seed: Date.now() >>> 0,
      autoPlaceObjectives,
    });
  };

  const handleGenerateRandomMap = () => {
    const res = generateRandomTerrain(Date.now() >>> 0);
    setRandomTerrain(res.terrain);
    setMapPresetId('random');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
          <div>
            <h1 className="text-lg font-bold text-slate-100">
              OPR: Grimdark Future Firefight <span className="text-amber-400 text-sm">v3.6.1</span>
            </h1>
            <p className="text-xs text-slate-400">
              Préparez vos listes d'armée (presets 400 pts prêts à jouer ou import texte Army Forge / JSON).
            </p>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Top Settings Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-950/60 border border-slate-800 rounded-xl p-3.5">
            {/* Game Mode */}
            <div>
              <div className="text-xs font-semibold text-slate-300 mb-1.5">Mode de Jeu</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('ai');
                    if (p2Name === 'Joueur 2') setP2Name('Alien Hives (IA)');
                  }}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    mode === 'ai'
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Bot className="w-3.5 h-3.5" /> 1v1 vs IA
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('hotseat');
                    if (p2Name.includes('(IA)')) setP2Name('Alien Hives (J2)');
                  }}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    mode === 'hotseat'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" /> Hotseat 2J
                </button>
              </div>
            </div>

            {/* Map Selector */}
            <div>
              <div className="text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1">
                <Map className="w-3.5 h-3.5 text-amber-400" /> Table 48&quot;×48&quot; &amp; Décors
              </div>
              <div className="flex gap-1.5">
                <select
                  value={mapPresetId}
                  onChange={(e) => setMapPresetId(e.target.value)}
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100"
                >
                  {MAP_PRESETS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {randomTerrain && <option value="random">Carte Aléatoire ({randomTerrain.length} décors)</option>}
                </select>
                <button
                  type="button"
                  onClick={handleGenerateRandomMap}
                  title="Générer une carte aléatoire"
                  className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                >
                  <Shuffle className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Objective placement */}
            <div>
              <div className="text-xs font-semibold text-slate-300 mb-1.5">Objectifs (D3+2)</div>
              <label className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPlaceObjectives}
                  onChange={(e) => setAutoPlaceObjectives(e.target.checked)}
                  className="accent-amber-500"
                />
                <span className="text-xs text-slate-200">
                  Placement automatique (démarrage rapide)
                </span>
              </label>
            </div>
          </div>

          {/* Two Armies Side-by-Side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[
              {
                label: 'Joueur 1 (Sud)',
                accent: 'lime',
                name: p1Name,
                setName: setP1Name,
                text: p1Text,
                setText: setP1Text,
                parsed: parsedP1,
              },
              {
                label: mode === 'ai' ? 'Joueur 2 — IA (Nord)' : 'Joueur 2 (Nord)',
                accent: 'sky',
                name: p2Name,
                setName: setP2Name,
                text: p2Text,
                setText: setP2Text,
                parsed: parsedP2,
              },
            ].map((side, idx) => (
              <div
                key={idx}
                className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-bold uppercase tracking-wider ${
                      side.accent === 'lime' ? 'text-lime-400' : 'text-sky-400'
                    }`}
                  >
                    {side.label}
                  </span>
                  <input
                    type="text"
                    value={side.name}
                    onChange={(e) => side.setName(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 w-48"
                    placeholder="Nom du joueur/armée"
                  />
                </div>

                {/* Preset & Saved list bar */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <select
                    value=""
                    onChange={(e) => {
                      const preset = ARMY_PRESETS.find((p) => p.id === e.target.value);
                      if (preset) {
                        side.setText(preset.rawText);
                        side.setName(
                          idx === 1 && mode === 'ai'
                            ? `${preset.label.split('—')[0].trim()} (IA)`
                            : preset.label.split('—')[0].trim(),
                        );
                      }
                      const saved = savedLists.find((s) => s.id === e.target.value);
                      if (saved) {
                        side.setText(saved.rawText);
                        side.setName(saved.name);
                      }
                    }}
                    className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value="">-- Charger un preset 400 pts ou une liste sauvée --</option>
                    <optgroup label="Presets PDF v3.6.1 (400 pts)">
                      {ARMY_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                    {savedLists.length > 0 && (
                      <optgroup label="Listes sauvegardées">
                        {savedLists.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      const updated = saveArmyList(side.name, side.text);
                      setSavedLists(updated);
                    }}
                    title="Sauvegarder cette liste dans localStorage"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" /> Sauver
                  </button>
                </div>

                <textarea
                  value={side.text}
                  onChange={(e) => side.setText(e.target.value)}
                  rows={8}
                  spellCheck={false}
                  className="w-full bg-slate-900 border border-slate-700 focus:border-amber-500 rounded-lg p-2.5 font-mono text-[11px] text-slate-200 leading-relaxed outline-none resize-y"
                  placeholder="Collez ici votre export Army Forge (texte ou JSON)..."
                />

                {/* Parsed preview */}
                <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
                  {side.parsed.error ? (
                    <div className="text-xs text-rose-400 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{side.parsed.error}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-emerald-400 font-semibold flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {side.parsed.units.length} unité(s) détectée(s)
                        </span>
                        <span className="font-mono text-amber-400">{side.parsed.totalPoints} pts</span>
                      </div>
                      <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                        {side.parsed.units.map((u) => (
                          <div
                            key={u.id}
                            className="bg-slate-950/70 border border-slate-800 rounded px-2 py-1 text-[11px]"
                          >
                            <div className="flex items-center justify-between font-medium text-slate-200">
                              <span>
                                {u.name} [{u.size}] (Q{u.quality}+ D{u.defense}+ T{u.tough})
                              </span>
                              <span className="text-slate-400 font-mono">{u.cost}p</span>
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {u.weapons
                                .map(
                                  (w) =>
                                    `${w.count > 1 ? `${w.count}x ` : ''}${w.weapon.name} (${w.weapon.range ? `${w.weapon.range}", ` : ''}A${w.weapon.attacks})`,
                                )
                                .join(' • ')}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {u.rules.map(formatRule).join(', ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Saved lists management if any */}
          {savedLists.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap text-xs text-slate-400">
              <span>Listes sauvées :</span>
              {savedLists.map((s) => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1.5 bg-slate-800/80 border border-slate-700 rounded-full px-2.5 py-0.5 text-[11px] text-slate-300"
                >
                  {s.name}
                  <button
                    type="button"
                    onClick={() => setSavedLists(deleteSavedList(s.id))}
                    className="text-slate-500 hover:text-rose-400"
                    title="Supprimer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/80 flex items-center justify-between">
          <div className="text-xs text-slate-400">
            Règles : OPR Grimdark Future Firefight v3.6.1 (Table 48&quot;×48&quot;, 4 Rounds, D3+2 Objectifs).
          </div>
          <button
            type="button"
            disabled={!canLaunch}
            onClick={handleLaunch}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold text-sm flex items-center gap-2 transition shadow-lg shadow-amber-500/20"
          >
            <Play className="w-4 h-4 fill-current" />
            Lancer la Partie
          </button>
        </div>
      </div>
    </div>
  );
};
