import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  RotateCcw,
  Ruler,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { calculateExpectedDamage } from '../engine/combat';
import {
  BOARD_SIZE,
  canUnitChargeTarget,
  clampToBoard,
  computeSquadFormation,
  dist,
  edgeDist,
  evaluateUnitCover,
  getUnitMaxMove,
  hasModelLineOfSight,
  validateUnitPlacement,
} from '../engine/geometry';
import {
  getAliveModels,
  getModelEffectiveWeapons,
  getUnitCasterLevel,
  hasRule,
  isHeroUnit,
  unitHasRule,
} from '../engine/ruleHelpers';
import { getDeploymentBounds } from '../engine/rules';
import type { GameState, UnitState, Vec2, VisualEvent } from '../engine/types';

const BASE_PX_PER_INCH = 20;

interface BattlefieldCanvasProps {
  state: GameState;
  selectedUnitId: string | null;
  hoveredUnitId: string | null;
  pendingDeployUnitId: string | null;
  rulerMode: boolean;
  showGrid: boolean;
  isAiThinking: boolean;
  draftPositions: Vec2[] | null;
  onChangeDraftPositions: (pos: Vec2[] | null) => void;
  onSelectUnit: (unitId: string) => void;
  onHoverUnit: (unitId: string | null) => void;
  onPlaceObjective: (pt: Vec2) => void;
  onDeployUnit: (unitId: string, pos: Vec2[]) => void;
  onConfirmMove: (pos: Vec2[]) => void;
  onChargeTarget: (targetUnitId: string) => void;
  onShootTarget: (targetUnitId: string) => void;
  onResolvePushPos: (modelId: string, pt: Vec2) => void;
  onToggleRuler: () => void;
}

interface ActiveVfx {
  event: VisualEvent;
  expiresAt: number;
}

export const BattlefieldCanvas: React.FC<BattlefieldCanvasProps> = ({
  state,
  selectedUnitId,
  hoveredUnitId,
  pendingDeployUnitId,
  rulerMode,
  showGrid,
  isAiThinking,
  draftPositions,
  onChangeDraftPositions,
  onSelectUnit,
  onHoverUnit,
  onPlaceObjective,
  onDeployUnit,
  onConfirmMove,
  onChargeTarget,
  onShootTarget,
  onResolvePushPos,
  onToggleRuler,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [zoom, setZoom] = useState(0.8);
  const [pan, setPan] = useState<Vec2>({ x: 40, y: 20 });
  const [cursorBoard, setCursorBoard] = useState<Vec2 | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);

  const [panDrag, setPanDrag] = useState<{ startScreen: Vec2; startPan: Vec2 } | null>(null);
  const [rulerPoints, setRulerPoints] = useState<{ start: Vec2; end: Vec2 } | null>(null);
  const [draggingDraftModelIdx, setDraggingDraftModelIdx] = useState<number | null>(null);
  const vfxRef = useRef<ActiveVfx[]>([]);

  // Fit board nicely on initial mount
  const fitBoard = () => {
    const el = containerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const boardPx = BOARD_SIZE * BASE_PX_PER_INCH;
    const fitZoom = Math.max(0.45, Math.min(1.3, Math.min((w - 32) / boardPx, (h - 32) / boardPx)));
    setZoom(Number(fitZoom.toFixed(2)));
    setPan({
      x: (w - boardPx * fitZoom) / 2,
      y: (h - boardPx * fitZoom) / 2,
    });
  };

  useEffect(() => {
    fitBoard();
    const onResize = () => fitBoard();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Push new VFX events from state.lastEvents
  useEffect(() => {
    if (state.lastEvents.length > 0) {
      const now = Date.now();
      for (const ev of state.lastEvents) {
        vfxRef.current.push({
          event: ev,
          expiresAt: now + (ev.type === 'float_text' ? 1400 : 850),
        });
      }
    }
  }, [state.lastEvents]);

  const screenToBoard = (clientX: number, clientY: number): Vec2 => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 24, y: 24 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const scale = BASE_PX_PER_INCH * zoom;
    return {
      x: (sx - pan.x) / scale,
      y: (sy - pan.y) / scale,
    };
  };

  const isHumanTurn =
    state.mode === 'hotseat' || state.activePlayer === 'p1';

  const activeUnitObj = state.activeUnit
    ? state.units.find((u) => u.id === state.activeUnit!.unitId) ?? null
    : null;

  const consolidationUnitObj =
    state.phase === 'CONSOLIDATION' && state.pendingConsolidation
      ? state.units.find((u) => u.id === state.pendingConsolidation!.unitId) ?? null
      : null;

  const isBoundingStep =
    state.phase === 'UNIT_ACTION' &&
    Boolean(state.activeUnit && !state.activeUnit.boundingUsed && state.activeUnit.boundingMaxDist);

  const isMoveMode =
    isHumanTurn &&
    ((state.phase === 'UNIT_ACTION' && state.activeUnit?.subStep === 'move') ||
      (state.phase === 'CONSOLIDATION' && Boolean(consolidationUnitObj)) ||
      (isBoundingStep && state.activeUnit?.subStep === 'choose_action'));

  const moveUnit = consolidationUnitObj ?? activeUnitObj;

  const getCurrentMaxMove = (proposed?: Vec2[]): { maxMove: number; slowed: boolean } => {
    if (!moveUnit) return { maxMove: 0, slowed: false };
    if (state.phase === 'CONSOLIDATION' && state.pendingConsolidation) {
      return { maxMove: state.pendingConsolidation.maxDist, slowed: false };
    }
    if (isBoundingStep && state.activeUnit?.boundingMaxDist) {
      return { maxMove: state.activeUnit.boundingMaxDist, slowed: false };
    }
    const act = state.activeUnit?.action ?? 'advance';
    const res = getUnitMaxMove(moveUnit, act, state, proposed);
    return { maxMove: res.maxMove, slowed: res.slowedByDifficult };
  };

  // Validate current draft positions or cursor ghost
  const draftValidation = (() => {
    if (!moveUnit || !draftPositions) return null;
    const { maxMove } = getCurrentMaxMove(draftPositions);
    return validateUnitPlacement(moveUnit, draftPositions, state, { maxMove });
  })();

  const findModelAt = (pt: Vec2): { unit: UnitState; modelIdx: number } | null => {
    for (const u of state.units) {
      if (!u.deployed) continue;
      for (let i = 0; i < u.models.length; i++) {
        const m = u.models[i];
        if (!m.alive) continue;
        if (dist(pt, m) <= Math.max(m.baseRadius + 0.15, 0.7)) {
          return { unit: u, modelIdx: i };
        }
      }
    }
    return null;
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.45, Math.min(2.6, zoom * factor));
    const ratio = nextZoom / zoom;

    setPan({
      x: mx - (mx - pan.x) * ratio,
      y: my - (my - pan.y) * ratio,
    });
    setZoom(nextZoom);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    const pt = screenToBoard(e.clientX, e.clientY);

    // Middle mouse or Space+left click -> Pan
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      e.preventDefault();
      setPanDrag({ startScreen: { x: e.clientX, y: e.clientY }, startPan: { ...pan } });
      return;
    }

    // Right-click OR Ruler Mode left-click -> Measuring Tape
    if (e.button === 2 || (e.button === 0 && rulerMode)) {
      e.preventDefault();
      setRulerPoints({ start: pt, end: pt });
      return;
    }

    if (e.button !== 0 || isAiThinking || !isHumanTurn) return;

    // If dragging an individual draft model token
    if (isMoveMode && draftPositions && moveUnit) {
      const alive = getAliveModels(moveUnit);
      for (let i = 0; i < draftPositions.length; i++) {
        if (dist(pt, draftPositions[i]) <= (alive[i]?.baseRadius ?? 0.6) + 0.25) {
          setDraggingDraftModelIdx(i);
          return;
        }
      }
    }

    // Objective placement
    if (state.phase === 'OBJECTIVE_PLACEMENT') {
      onPlaceObjective(pt);
      return;
    }

    // Deployment / Scout / Ambush
    if (
      (state.phase === 'DEPLOYMENT' ||
        state.phase === 'SCOUT_DEPLOYMENT' ||
        state.phase === 'AMBUSH_DEPLOYMENT') &&
      pendingDeployUnitId
    ) {
      const unit = state.units.find((u) => u.id === pendingDeployUnitId);
      if (unit && !unit.deployed) {
        const isScout = state.phase === 'SCOUT_DEPLOYMENT';
        const bounds =
          state.phase === 'DEPLOYMENT' || isScout
            ? getDeploymentBounds(unit.owner, unit.models[0].baseRadius, isScout)
            : undefined;
        const form = computeSquadFormation(
          pt,
          unit.startingSize,
          unit.models[0].baseRadius,
          state,
          unit.id,
          bounds,
        );
        onDeployUnit(unit.id, form);
        return;
      }
    }

    // Pushing prompt
    if (state.phase === 'PUSH_PROMPT' && state.pendingPush) {
      const target = state.units.find((u) => u.id === state.pendingPush!.targetUnitId);
      const tm = target ? getAliveModels(target)[0] : null;
      if (tm && dist(tm, pt) <= 2.2) {
        onResolvePushPos(tm.id, clampToBoard(pt, tm.baseRadius));
        return;
      }
    }

    const hit = findModelAt(pt);

    // Shooting or Charging target click on enemy
    if (
      state.phase === 'UNIT_ACTION' &&
      activeUnitObj &&
      hit &&
      hit.unit.owner !== activeUnitObj.owner
    ) {
      if (state.activeUnit?.subStep === 'choose_action') {
        const chk = canUnitChargeTarget(activeUnitObj, hit.unit, state);
        if (chk.possible) {
          onChargeTarget(hit.unit.id);
          return;
        }
      }
      if (
        state.activeUnit?.subStep === 'shoot_or_cast' &&
        !state.activeUnit.shotUsed &&
        state.activeUnit.action !== 'rush'
      ) {
        onShootTarget(hit.unit.id);
        return;
      }
    }

    // Move placement click (translates squad cleanly within maxMove, preserving coherency)
    if (isMoveMode && moveUnit && !hit) {
      const alive = getAliveModels(moveUnit);
      const { maxMove } = getCurrentMaxMove();
      const cx = alive.reduce((s, m) => s + m.x, 0) / alive.length;
      const cy = alive.reduce((s, m) => s + m.y, 0) / alive.length;
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      const d = Math.hypot(dx, dy);
      const allowed = Math.max(0, maxMove - 0.05);
      const scaleStep = d > allowed && d > 1e-4 ? allowed / d : 1;
      const translated = alive.map((m) =>
        clampToBoard(
          { x: m.x + dx * scaleStep, y: m.y + dy * scaleStep },
          m.baseRadius,
        ),
      );
      const transMax = getCurrentMaxMove(translated).maxMove;
      if (validateUnitPlacement(moveUnit, translated, state, { maxMove: transMax }).valid) {
        onChangeDraftPositions(translated);
        return;
      }
      const clampedTarget = { x: cx + dx * scaleStep, y: cy + dy * scaleStep };
      const form = computeSquadFormation(
        clampedTarget,
        alive.length,
        alive[0].baseRadius,
        state,
        moveUnit.id,
      );
      onChangeDraftPositions(form);
      return;
    }

    if (hit) {
      onSelectUnit(hit.unit.id);
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (panDrag) {
      setPan({
        x: panDrag.startPan.x + (e.clientX - panDrag.startScreen.x),
        y: panDrag.startPan.y + (e.clientY - panDrag.startScreen.y),
      });
      return;
    }

    const pt = screenToBoard(e.clientX, e.clientY);
    setCursorBoard(pt);

    if (rulerPoints) {
      setRulerPoints((prev) => (prev ? { ...prev, end: pt } : null));
      return;
    }

    if (draggingDraftModelIdx !== null && draftPositions && moveUnit) {
      const alive = getAliveModels(moveUnit);
      const r = alive[draggingDraftModelIdx]?.baseRadius ?? 0.5;
      const next = [...draftPositions];
      next[draggingDraftModelIdx] = clampToBoard(pt, r);
      onChangeDraftPositions(next);
      return;
    }

    const hit = findModelAt(pt);
    const nextHover = hit?.unit.id ?? null;
    if (nextHover !== hoveredUnitId) {
      onHoverUnit(nextHover);
    }
  };

  const handleMouseUp = () => {
    setPanDrag(null);
    setDraggingDraftModelIdx(null);
    if (rulerPoints && dist(rulerPoints.start, rulerPoints.end) < 0.25) {
      setRulerPoints(null);
    }
  };

  // Main Canvas Draw Loop (with smooth VFX tick when animations are active)
  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const dpr = window.devicePixelRatio || 1;
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (canvas.width !== Math.floor(cw * dpr) || canvas.height !== Math.floor(ch * dpr)) {
        canvas.width = Math.floor(cw * dpr);
        canvas.height = Math.floor(ch * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, cw, ch);

      const scale = BASE_PX_PER_INCH * zoom;
      ctx.translate(pan.x, pan.y);

      const boardPx = BOARD_SIZE * scale;

      // Board background
      const bgGrad = ctx.createRadialGradient(
        boardPx / 2,
        boardPx / 2,
        boardPx * 0.1,
        boardPx / 2,
        boardPx / 2,
        boardPx * 0.75,
      );
      bgGrad.addColorStop(0, '#131b2b');
      bgGrad.addColorStop(1, '#0c121e');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, boardPx, boardPx);

      // Grid lines
      if (showGrid) {
        for (let i = 0; i <= BOARD_SIZE; i++) {
          const pos = i * scale;
          const isMajor = i % 6 === 0;
          ctx.strokeStyle = isMajor ? 'rgba(148, 163, 184, 0.18)' : 'rgba(148, 163, 184, 0.05)';
          ctx.lineWidth = isMajor ? 1 : 0.5;
          ctx.beginPath();
          ctx.moveTo(pos, 0);
          ctx.lineTo(pos, boardPx);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(0, pos);
          ctx.lineTo(boardPx, pos);
          ctx.stroke();
        }
      }

      // Edge Inch Markers
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.font = `${Math.max(9, Math.min(12, scale * 0.45))}px ui-monospace, monospace`;
      for (let i = 6; i < BOARD_SIZE; i += 6) {
        ctx.fillText(`${i}"`, i * scale + 2, 12);
        ctx.fillText(`${i}"`, 3, i * scale - 3);
      }

      // Deployment Zones during setup phases
      if (
        state.phase === 'OBJECTIVE_PLACEMENT' ||
        state.phase === 'DEPLOYMENT' ||
        state.phase === 'SCOUT_DEPLOYMENT'
      ) {
        // P2 North Zone (0..12")
        ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
        ctx.fillRect(0, 0, boardPx, 12 * scale);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, 12 * scale);
        ctx.lineTo(boardPx, 12 * scale);
        ctx.stroke();

        // P1 South Zone (36..48")
        ctx.fillStyle = 'rgba(132, 204, 22, 0.08)';
        ctx.fillRect(0, 36 * scale, boardPx, 12 * scale);
        ctx.strokeStyle = 'rgba(132, 204, 22, 0.45)';
        ctx.beginPath();
        ctx.moveTo(0, 36 * scale);
        ctx.lineTo(boardPx, 36 * scale);
        ctx.stroke();
        ctx.setLineDash([]);

        if (state.phase === 'SCOUT_DEPLOYMENT') {
          const scoutY = state.activePlayer === 'p1' ? 27 * scale : 21 * scale;
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(0, scoutY);
          ctx.lineTo(boardPx, scoutY);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Terrain Polygons
      for (const piece of state.terrain) {
        if (piece.points.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(piece.points[0].x * scale, piece.points[0].y * scale);
        for (let i = 1; i < piece.points.length; i++) {
          ctx.lineTo(piece.points[i].x * scale, piece.points[i].y * scale);
        }
        ctx.closePath();

        if (piece.type === 'sight_blocker') {
          ctx.fillStyle = 'rgba(51, 65, 85, 0.88)';
          ctx.fill();
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (piece.type === 'cover') {
          ctx.fillStyle = 'rgba(217, 119, 6, 0.22)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = 'rgba(132, 204, 22, 0.16)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(163, 230, 53, 0.65)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([2, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        const cx = (piece.points.reduce((s, p) => s + p.x, 0) / piece.points.length) * scale;
        const cy = (piece.points.reduce((s, p) => s + p.y, 0) / piece.points.length) * scale;
        ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
        ctx.font = `600 ${Math.max(8, Math.min(11, scale * 0.4))}px sans-serif`;
        ctx.textAlign = 'center';
        const tag =
          piece.type === 'sight_blocker'
            ? 'BLOQUANT'
            : piece.type === 'cover'
              ? 'COUVERT +1'
              : 'DIFFICILE 6"';
        ctx.fillText(tag, cx, cy + 3);
      }

      // Objectives (1" marker + 3" control aura)
      for (const obj of state.objectives) {
        const ox = obj.x * scale;
        const oy = obj.y * scale;
        const color =
          obj.owner === 'p1' ? '#84cc16' : obj.owner === 'p2' ? '#38bdf8' : '#f59e0b';
        const auraR = (obj.radius + 3.0) * scale;

        ctx.beginPath();
        ctx.arc(ox, oy, auraR, 0, Math.PI * 2);
        ctx.fillStyle =
          obj.owner === 'p1'
            ? 'rgba(132, 204, 22, 0.08)'
            : obj.owner === 'p2'
              ? 'rgba(56, 189, 248, 0.08)'
              : 'rgba(245, 158, 11, 0.06)';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;

        ctx.beginPath();
        ctx.arc(ox, oy, obj.radius * scale, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.font = `700 ${Math.max(9, scale * 0.45)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(obj.id.replace('obj_', 'O'), ox, oy + 3.5);
      }

      // Hover weapon range rings for hovered or selected unit
      const rangeFocusId = hoveredUnitId ?? selectedUnitId;
      if (rangeFocusId) {
        const ru = state.units.find((u) => u.id === rangeFocusId);
        if (ru && ru.deployed) {
          const alive = getAliveModels(ru);
          const incRange = unitHasRule(ru, 'Increased Shooting Range', state) ? 6 : 0;
          const uniqueRanges = new Set<number>();
          for (const m of alive) {
            for (const w of getModelEffectiveWeapons(m)) {
              if (w.range > 0) uniqueRanges.add(w.range + incRange);
            }
          }
          for (const rVal of uniqueRanges) {
            for (const m of alive) {
              ctx.beginPath();
              ctx.arc(m.x * scale, m.y * scale, (rVal + m.baseRadius) * scale, 0, Math.PI * 2);
              ctx.strokeStyle =
                ru.owner === 'p1' ? 'rgba(132, 204, 22, 0.25)' : 'rgba(56, 189, 248, 0.25)';
              ctx.lineWidth = 1.2;
              ctx.setLineDash([6, 4]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
        }
      }

      // Movement range preview ring around moving unit
      if (isMoveMode && moveUnit) {
        const { maxMove } = getCurrentMaxMove(draftPositions ?? undefined);
        const alive = getAliveModels(moveUnit);
        for (const m of alive) {
          ctx.beginPath();
          ctx.arc(m.x * scale, m.y * scale, maxMove * scale, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(251, 191, 36, 0.05)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // LoS & Expected Damage preview ray from active unit to hovered enemy
      if (
        state.phase === 'UNIT_ACTION' &&
        activeUnitObj &&
        hoveredUnitId &&
        hoveredUnitId !== activeUnitObj.id
      ) {
        const target = state.units.find((u) => u.id === hoveredUnitId);
        if (target && target.owner !== activeUnitObj.owner && target.deployed) {
          const aAlive = getAliveModels(activeUnitObj);
          const tAlive = getAliveModels(target);
          if (aAlive.length > 0 && tAlive.length > 0) {
            const am = aAlive[0];
            const tm = tAlive[0];
            const hasIndirect =
              state.activeUnit?.action === 'hold' &&
              getModelEffectiveWeapons(am).some((w) => hasRule(w.rules, 'Indirect'));
            const hasLoS = hasModelLineOfSight(
              am,
              activeUnitObj.id,
              activeUnitObj.owner,
              tm,
              target.id,
              state.units,
              state.terrain,
              false,
            );
            const coverEval = evaluateUnitCover(
              activeUnitObj,
              target,
              state.units,
              state.terrain,
              hasIndirect,
            );

            ctx.beginPath();
            ctx.moveTo(am.x * scale, am.y * scale);
            ctx.lineTo(tm.x * scale, tm.y * scale);
            ctx.strokeStyle = !hasLoS
              ? hasIndirect
                ? '#c084fc'
                : '#ef4444'
              : coverEval.inCover
                ? '#f59e0b'
                : '#22c55e';
            ctx.lineWidth = 2.2;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            const dEdge = Math.max(0, edgeDist(am, tm));
            const rep = calculateExpectedDamage(
              activeUnitObj,
              target,
              state.activeUnit?.action === 'charge' ? 'melee' : 'shooting',
              state,
              false,
              state.activeUnit?.action === 'hold',
            );
            const midX = ((am.x + tm.x) / 2) * scale;
            const midY = ((am.y + tm.y) / 2) * scale - 10;
            const label = `${dEdge.toFixed(1)}" | ${!hasLoS ? (hasIndirect ? 'Indirect' : 'Bloqué') : coverEval.inCover ? 'Couvert +1' : 'LoS OK'} | ~${rep.expectedWounds} PV`;

            ctx.font = '600 11px sans-serif';
            const tw = ctx.measureText(label).width + 12;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
            ctx.fillRect(midX - tw / 2, midY - 12, tw, 18);
            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 1;
            ctx.strokeRect(midX - tw / 2, midY - 12, tw, 18);
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.fillText(label, midX, midY);
          }
        }
      }

      // Draw all deployed units & models
      for (const unit of state.units) {
        if (!unit.deployed) continue;
        const alive = getAliveModels(unit);
        if (alive.length === 0) continue;

        const isSelected = unit.id === selectedUnitId || unit.id === state.activeUnit?.unitId;
        const isChargeable =
          isHumanTurn &&
          state.phase === 'UNIT_ACTION' &&
          state.activeUnit?.subStep === 'choose_action' &&
          activeUnitObj &&
          unit.owner !== activeUnitObj.owner &&
          canUnitChargeTarget(activeUnitObj, unit, state).possible;
        const isP1 = unit.owner === 'p1';
        const baseColor = isP1 ? '#84cc16' : '#38bdf8';
        const darkColor = isP1 ? '#1a2e05' : '#082f49';

        // Squad coherency connector lines
        if (alive.length > 1) {
          ctx.beginPath();
          for (let i = 0; i < alive.length; i++) {
            const nxt = alive[(i + 1) % alive.length];
            ctx.moveTo(alive[i].x * scale, alive[i].y * scale);
            ctx.lineTo(nxt.x * scale, nxt.y * scale);
          }
          ctx.strokeStyle = isP1 ? 'rgba(132, 204, 22, 0.4)' : 'rgba(56, 189, 248, 0.4)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        const isHero = isHeroUnit(unit, state);
        const casterLvl = getUnitCasterLevel(unit, state);

        for (const m of alive) {
          const mx = m.x * scale;
          const my = m.y * scale;
          const mr = m.baseRadius * scale;

          // Charge target highlight halo
          if (isChargeable) {
            ctx.beginPath();
            ctx.arc(mx, my, mr + 7, 0, Math.PI * 2);
            ctx.strokeStyle = '#fb7185';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // Selection halo
          if (isSelected) {
            ctx.beginPath();
            ctx.arc(mx, my, mr + 5, 0, Math.PI * 2);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2.5;
            ctx.stroke();
          }

          // Model base circle
          ctx.beginPath();
          ctx.arc(mx, my, mr, 0, Math.PI * 2);
          ctx.fillStyle = unit.activated ? '#1e293b' : darkColor;
          ctx.fill();
          ctx.strokeStyle = unit.shaken ? '#f59e0b' : unit.activated ? '#64748b' : baseColor;
          ctx.lineWidth = isHero ? 3 : 2;
          ctx.stroke();

          // Unit short glyph / initials
          const initials = unit.name
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0])
            .join('')
            .toUpperCase();
          ctx.fillStyle = unit.activated ? '#94a3b8' : '#f8fafc';
          ctx.font = `700 ${Math.max(8, mr * 0.72)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(initials, mx, my + mr * 0.25);

          // HP (Tough) Bar
          const hpRem = Math.max(0, m.tough - m.wounds);
          const hpFrac = hpRem / m.tough;
          const barW = Math.max(20, mr * 2);
          const barH = 4;
          const bx = mx - barW / 2;
          const by = my + mr + 4;
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
          ctx.fillStyle = hpFrac > 0.5 ? '#22c55e' : hpFrac > 0.25 ? '#f59e0b' : '#ef4444';
          ctx.fillRect(bx, by, barW * hpFrac, barH);

          // Status chips above model
          let chipOffset = 0;
          const drawChip = (text: string, bg: string) => {
            const cy = my - mr - 7;
            const cx = mx + chipOffset;
            ctx.fillStyle = bg;
            ctx.beginPath();
            ctx.arc(cx, cy, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = '700 8px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(text, cx, cy + 3);
            chipOffset += 14;
          };

          if (unit.shaken) drawChip('S', '#d97706');
          if (unit.fatigued) drawChip('F', '#9333ea');
          if (unit.activated) drawChip('✓', '#475569');
          if (casterLvl > 0 && unit.spellTokens > 0) drawChip(`${unit.spellTokens}`, '#0ea5e9');
        }

        // Unit name label under centroid
        const cx = (alive.reduce((s, m) => s + m.x, 0) / alive.length) * scale;
        const maxY = Math.max(...alive.map((m) => m.y * scale + m.baseRadius * scale));
        ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
        ctx.font = '600 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(unit.name, cx, maxY + 18);
      }

      // Draft movement ghost tokens
      if (isMoveMode && moveUnit && draftPositions) {
        const alive = getAliveModels(moveUnit);
        const valid = draftValidation?.valid ?? true;
        draftPositions.forEach((pos, idx) => {
          const origin = alive[idx];
          if (!origin) return;
          ctx.beginPath();
          ctx.moveTo(origin.x * scale, origin.y * scale);
          ctx.lineTo(pos.x * scale, pos.y * scale);
          ctx.strokeStyle = valid ? 'rgba(251, 191, 36, 0.7)' : 'rgba(239, 68, 68, 0.8)';
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.beginPath();
          ctx.arc(pos.x * scale, pos.y * scale, origin.baseRadius * scale, 0, Math.PI * 2);
          ctx.fillStyle = valid ? 'rgba(251, 191, 36, 0.25)' : 'rgba(239, 68, 68, 0.25)';
          ctx.fill();
          ctx.strokeStyle = valid ? '#fbbf24' : '#ef4444';
          ctx.lineWidth = 2;
          ctx.stroke();
        });
      }

      // Cursor ghosts for Objective placement & Deployment
      if (cursorBoard && isHumanTurn && !isAiThinking) {
        if (state.phase === 'OBJECTIVE_PLACEMENT') {
          const valid =
            cursorBoard.y >= 12.5 &&
            cursorBoard.y <= 35.5 &&
            state.objectives.every((o) => dist(o, cursorBoard) >= 9.0);
          ctx.beginPath();
          ctx.arc(cursorBoard.x * scale, cursorBoard.y * scale, 0.5 * scale, 0, Math.PI * 2);
          ctx.strokeStyle = valid ? '#22c55e' : '#ef4444';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cursorBoard.x * scale, cursorBoard.y * scale, 9 * scale, 0, Math.PI * 2);
          ctx.strokeStyle = valid ? 'rgba(34, 197, 94, 0.25)' : 'rgba(239, 68, 68, 0.25)';
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (
          (state.phase === 'DEPLOYMENT' ||
            state.phase === 'SCOUT_DEPLOYMENT' ||
            state.phase === 'AMBUSH_DEPLOYMENT') &&
          pendingDeployUnitId
        ) {
          const du = state.units.find((u) => u.id === pendingDeployUnitId);
          if (du && !du.deployed) {
            const isScout = state.phase === 'SCOUT_DEPLOYMENT';
            const bounds =
              state.phase === 'DEPLOYMENT' || isScout
                ? getDeploymentBounds(du.owner, du.models[0].baseRadius, isScout)
                : undefined;
            const form = computeSquadFormation(
              cursorBoard,
              du.startingSize,
              du.models[0].baseRadius,
              state,
              du.id,
              bounds,
            );
            let valid = validateUnitPlacement(du, form, state, { bounds }).valid;
            if (state.phase === 'SCOUT_DEPLOYMENT' || state.phase === 'AMBUSH_DEPLOYMENT') {
              const minED = isScout ? 9.0 : unitHasRule(du, 'Infiltrate', state) ? 3.0 : 9.0;
              for (const pos of form) {
                for (const enemy of state.units) {
                  if (enemy.owner === du.owner || !enemy.deployed) continue;
                  if (isScout && unitHasRule(enemy, 'Scout', state)) continue;
                  if (getAliveModels(enemy).some((em) => dist(pos, em) - du.models[0].baseRadius - em.baseRadius <= minED)) {
                    valid = false;
                  }
                }
              }
            }
            for (const p of form) {
              ctx.beginPath();
              ctx.arc(p.x * scale, p.y * scale, du.models[0].baseRadius * scale, 0, Math.PI * 2);
              ctx.fillStyle = valid ? 'rgba(34, 197, 94, 0.28)' : 'rgba(239, 68, 68, 0.28)';
              ctx.fill();
              ctx.strokeStyle = valid ? '#22c55e' : '#ef4444';
              ctx.lineWidth = 2;
              ctx.stroke();
            }
          }
        }
      }

      // Dynamic Measuring Tape
      if (rulerPoints) {
        const { start, end } = rulerPoints;
        const d = dist(start, end);
        ctx.beginPath();
        ctx.moveTo(start.x * scale, start.y * scale);
        ctx.lineTo(end.x * scale, end.y * scale);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(start.x * scale, start.y * scale, 4, 0, Math.PI * 2);
        ctx.arc(end.x * scale, end.y * scale, 4, 0, Math.PI * 2);
        ctx.fill();

        const mx = ((start.x + end.x) / 2) * scale;
        const my = ((start.y + end.y) / 2) * scale - 10;
        const txt = `${d.toFixed(2)}"`;
        ctx.font = '700 12px ui-monospace, monospace';
        const tw = ctx.measureText(txt).width + 12;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
        ctx.fillRect(mx - tw / 2, my - 13, tw, 18);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1;
        ctx.strokeRect(mx - tw / 2, my - 13, tw, 18);
        ctx.fillStyle = '#fef08a';
        ctx.textAlign = 'center';
        ctx.fillText(txt, mx, my);
      }

      // Transient VFX
      const now = Date.now();
      vfxRef.current = vfxRef.current.filter((v) => v.expiresAt > now);
      for (const v of vfxRef.current) {
        const life = Math.max(0, Math.min(1, (v.expiresAt - now) / 850));
        ctx.save();
        ctx.globalAlpha = life;
        if (v.event.type === 'shot' || v.event.type === 'spell') {
          ctx.beginPath();
          ctx.moveTo(v.event.from.x * scale, v.event.from.y * scale);
          ctx.lineTo(v.event.to.x * scale, v.event.to.y * scale);
          ctx.strokeStyle = v.event.color;
          ctx.lineWidth = v.event.type === 'spell' ? 3.5 : 2.5;
          ctx.stroke();
        } else if (v.event.type === 'blast') {
          ctx.beginPath();
          ctx.arc(
            v.event.at.x * scale,
            v.event.at.y * scale,
            v.event.radius * scale * (1.1 - life * 0.4),
            0,
            Math.PI * 2,
          );
          ctx.strokeStyle = v.event.color;
          ctx.lineWidth = 3;
          ctx.stroke();
        } else if (v.event.type === 'melee') {
          ctx.beginPath();
          ctx.arc(v.event.at.x * scale, v.event.at.y * scale, (1.4 - life * 0.5) * scale, 0, Math.PI * 2);
          ctx.strokeStyle = v.event.color;
          ctx.lineWidth = 3;
          ctx.stroke();
        } else if (v.event.type === 'float_text') {
          const rise = (1 - life) * 18;
          ctx.fillStyle = v.event.color;
          ctx.font = '800 13px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(v.event.text, v.event.at.x * scale, v.event.at.y * scale - 14 - rise);
        }
        ctx.restore();
      }

      // Outer 48"x48" board border
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, boardPx, boardPx);

      ctx.restore();

      if (vfxRef.current.length > 0) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  });

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden bg-slate-950 select-none">
      <canvas
        ref={canvasRef}
        className={`tabletop-canvas w-full h-full ${
          rulerMode ? 'cursor-crosshair' : spaceDown || panDrag ? 'cursor-grab' : 'cursor-default'
        }`}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* Top-left Canvas Toolbar */}
      <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-slate-900/90 backdrop-blur border border-slate-700/80 rounded-lg p-1.5 shadow-lg">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.6, Number((z * 1.15).toFixed(2))))}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
          title="Zoomer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.45, Number((z * 0.87).toFixed(2))))}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
          title="Dézoomer"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={fitBoard}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
          title="Recentrer la table 48x48"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <div className="w-px h-4 bg-slate-700 mx-0.5" />
        <button
          type="button"
          onClick={onToggleRuler}
          className={`flex items-center gap-1.5 px-2 py-1 rounded text-xs font-medium transition ${
            rulerMode
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
          title="Règle de mesure (R) — ou Clic Droit glissé à tout moment"
        >
          <Ruler className="w-3.5 h-3.5" />
          <span>Règle (R)</span>
        </button>
      </div>

      {/* Bottom-left Coordinate & Hint Pill */}
      <div className="absolute bottom-3 left-3 flex items-center gap-3 bg-slate-900/85 backdrop-blur border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-400 pointer-events-none">
        {cursorBoard && (
          <span className="font-mono text-slate-300">
            {cursorBoard.x.toFixed(1)}" × {cursorBoard.y.toFixed(1)}"
          </span>
        )}
        <span>Clic droit : Mesurer • Molette : Zoom • Espace+Clic : Déplacer caméra</span>
      </div>

      {/* Move validation floating confirm bar */}
      {isMoveMode && draftPositions && moveUnit && (
        <div className="absolute bottom-3 right-3 flex items-center gap-2 bg-slate-900/95 backdrop-blur border border-slate-700 rounded-xl px-3 py-2 shadow-xl">
          <div className="text-xs">
            {draftValidation?.valid ? (
              <span className="text-emerald-400 font-medium">
                Placement valide — glissez les pions pour ajuster la cohésion
              </span>
            ) : (
              <span className="text-rose-400 font-medium">
                {draftValidation?.reason ?? 'Position invalide'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onChangeDraftPositions(null)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="Réinitialiser"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!draftValidation?.valid}
            onClick={() => onConfirmMove(draftPositions)}
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-950 font-semibold text-xs transition"
          >
            Valider le mouvement
          </button>
        </div>
      )}
    </div>
  );
};
