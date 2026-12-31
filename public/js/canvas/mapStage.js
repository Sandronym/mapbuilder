/**
 * Interactive Map Stage Controller.
 * Manages base rendering (cached offscreen), non-destructive filter pass,
 * zoom/pan transform, vector painting, vertex editing, drag-move, eraser, and hit-testing.
 */

import { clamp, distToSegment, pointInPolygon, simplifyPath, smoothPolygon, smoothPolyline } from '/shared/math/prng.js';
import { applyMapFilters } from '/shared/renderer/filterEngine.js';
import { renderMapToCanvas } from '/shared/renderer/mapRenderer.js';
import { ELEMENT_CATALOG, makeId } from '/shared/schema/mapDocument.js';
import { emit, findFeatureById, pushHistory, state } from '../state.js';

export class MapStage {
  constructor({ stageEl, viewportEl, mapCanvas, overlayCanvas, onStatus, onCoords, onToast }) {
    this.stageEl = stageEl;
    this.viewportEl = viewportEl;
    this.mapCanvas = mapCanvas;
    this.overlayCanvas = overlayCanvas;
    this.mapCtx = mapCanvas.getContext('2d');
    this.ovCtx = overlayCanvas.getContext('2d');
    this.onStatus = onStatus;
    this.onCoords = onCoords;
    this.onToast = onToast;

    // Offscreen canvas holds unfiltered rendered map so filter sliders run at 60fps
    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.width = 1200;
    this.baseCanvas.height = 720;
    this.baseCtx = this.baseCanvas.getContext('2d');

    this.spaceDown = false;
    this.dragMode = null; // 'pan' | 'move' | 'vertex' | 'draw' | 'compare'
    this.dragStartClient = null;
    this.dragStartPan = null;
    this.dragStartMap = null;
    this.activeDrawPoints = [];
    this.dragVertex = null; // { feature, index }
    this.dragOriginal = null;
    this.activePointers = new Map();
    this.pinchStart = null;
    this.rafId = null;

    this.bindEvents();
    this.fitToViewport();
    this.renderFull();
  }

  fitToViewport() {
    const rect = this.stageEl.getBoundingClientRect();
    const availW = Math.max(120, rect.width - 32);
    const availH = Math.max(120, rect.height - 72);
    const scale = Math.min(availW / state.doc.width, availH / state.doc.height, 1.35);
    state.zoom = Math.max(0.12, Math.round(scale * 100) / 100);
    state.panX = 0;
    state.panY = 0;
    this.applyTransform();
  }

  applyTransform() {
    const w = state.doc.width;
    const h = state.doc.height;
    this.viewportEl.style.width = `${w}px`;
    this.viewportEl.style.height = `${h}px`;
    this.viewportEl.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    const readout = document.getElementById('zoom-readout');
    if (readout) readout.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  renderFull() {
    const t0 = performance.now();
    const w = state.doc.width;
    const h = state.doc.height;
    if (this.mapCanvas.width !== w || this.mapCanvas.height !== h) {
      this.mapCanvas.width = this.overlayCanvas.width = this.baseCanvas.width = w;
      this.mapCanvas.height = this.overlayCanvas.height = this.baseCanvas.height = h;
    }

    renderMapToCanvas(this.baseCtx, state.doc, state.activeStyle, {
      showVectorOverlay: false,
    });
    this.applyFiltersOnly();
    this.renderOverlay();
    state.lastRenderMs = Math.max(1, Math.round(performance.now() - t0));
    this.onStatus?.();
  }

  applyFiltersOnly() {
    applyMapFilters(this.mapCtx, this.baseCanvas, state.filters, {
      compareSplit: state.compareActive ? state.compareSplit : null,
    });
  }

  renderOverlay() {
    const ctx = this.ovCtx;
    const w = state.doc.width;
    const h = state.doc.height;
    ctx.clearRect(0, 0, w, h);

    // Optional studio alignment grid
    if (state.showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(212, 162, 89, 0.22)';
      ctx.lineWidth = 0.8;
      for (let x = 60; x < w; x += 60) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = 60; y < h; y += 60) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      ctx.restore();
    }

    // Vector X-Ray / Selection / Vertex handles
    const showOverlay = state.showVectorOverlay || state.phase === 'edit' && (state.selectedId || state.hoveredId || state.activeTool === 'vertices');
    if (showOverlay) {
      ctx.save();
      for (const poly of state.doc.polygons) {
        const isSel = poly.id === state.selectedId;
        const isHov = poly.id === state.hoveredId;
        if (!state.showVectorOverlay && !isSel && !isHov && state.activeTool !== 'vertices') continue;
        const cat = ELEMENT_CATALOG[poly.kind] || { color: '#ffaa00' };
        ctx.beginPath();
        poly.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
        ctx.closePath();
        ctx.fillStyle = cat.color;
        ctx.globalAlpha = isSel ? 0.24 : isHov ? 0.14 : state.showVectorOverlay ? 0.11 : 0;
        ctx.fill();
        ctx.globalAlpha = isSel ? 1 : state.showVectorOverlay ? 0.78 : 0.7;
        ctx.strokeStyle = isSel ? '#fff3c4' : cat.color;
        ctx.lineWidth = isSel ? 2.4 : isHov ? 1.8 : 1.15;
        ctx.setLineDash(isSel ? [] : [5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        if ((isSel || state.activeTool === 'vertices') && poly.points.length <= 160) {
          for (const [vx, vy] of poly.points) {
            ctx.fillStyle = isSel ? '#ffd166' : '#f8fafc';
            ctx.strokeStyle = '#181410';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(vx, vy, isSel ? 4 : 2.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      for (const line of state.doc.polylines) {
        const isSel = line.id === state.selectedId;
        const isHov = line.id === state.hoveredId;
        if (!state.showVectorOverlay && !isSel && !isHov && state.activeTool !== 'vertices') continue;
        const cat = ELEMENT_CATALOG[line.kind] || { color: '#38bdf8' };
        ctx.beginPath();
        line.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
        ctx.strokeStyle = isSel ? '#fff3c4' : cat.color;
        ctx.lineWidth = isSel ? 3.2 : isHov ? 2.3 : 1.6;
        ctx.globalAlpha = 0.92;
        ctx.stroke();

        if ((isSel || state.activeTool === 'vertices') && line.points.length <= 120) {
          for (const [vx, vy] of line.points) {
            ctx.fillStyle = isSel ? '#ffd166' : '#7dd3fc';
            ctx.strokeStyle = '#111';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(vx, vy, isSel ? 4.3 : 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      for (const pt of state.doc.points) {
        const isSel = pt.id === state.selectedId;
        const isHov = pt.id === state.hoveredId;
        if (!state.showVectorOverlay && !isSel && !isHov) continue;
        const cat = ELEMENT_CATALOG[pt.kind] || { color: '#f87171' };
        ctx.fillStyle = cat.color;
        ctx.strokeStyle = isSel ? '#fff3c4' : '#111';
        ctx.lineWidth = isSel ? 2.6 : 1.2;
        ctx.globalAlpha = 0.95;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isSel ? 8.5 : isHov ? 7 : 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Active freehand draw preview
    if (this.activeDrawPoints.length > 0) {
      const cat = ELEMENT_CATALOG[state.activeTool] || { color: '#ffd166' };
      ctx.save();
      ctx.beginPath();
      this.activeDrawPoints.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      if (cat.geometry === 'polygon' && this.activeDrawPoints.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = cat.color;
        ctx.globalAlpha = 0.25;
        ctx.fill();
      }
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = cat.color;
      ctx.lineWidth = 2.6;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();
    }
  }

  clientToMap(clientX, clientY) {
    const rect = this.overlayCanvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * state.doc.width;
    const y = ((clientY - rect.top) / rect.height) * state.doc.height;
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }

  hitTest(mx, my) {
    // 1. Points first (highest priority)
    for (let i = state.doc.points.length - 1; i >= 0; i--) {
      const pt = state.doc.points[i];
      if (Math.hypot(pt.x - mx, pt.y - my) <= 14) return pt.id;
    }
    // 2. Labels
    for (let i = state.doc.labels.length - 1; i >= 0; i--) {
      const lb = state.doc.labels[i];
      if (Math.hypot(lb.x - mx, lb.y - my) <= 22) return lb.id;
    }
    // 3. Polylines
    for (let i = state.doc.polylines.length - 1; i >= 0; i--) {
      const line = state.doc.polylines[i];
      for (let s = 0; s < line.points.length - 1; s++) {
        if (distToSegment([mx, my], line.points[s], line.points[s + 1]) <= 9) return line.id;
      }
    }
    // 4. Polygons (smallest non-landmass first)
    const nonLand = state.doc.polygons.filter((p) => p.kind !== 'landmass').slice().reverse();
    for (const poly of nonLand) {
      if (pointInPolygon([mx, my], poly.points)) return poly.id;
    }
    const lands = state.doc.polygons.filter((p) => p.kind === 'landmass').slice().reverse();
    for (const poly of lands) {
      if (pointInPolygon([mx, my], poly.points)) return poly.id;
    }
    return null;
  }

  hitTestVertex(mx, my) {
    const tol = 9;
    const targetIds = state.selectedId ? [state.selectedId] : [];
    const pools = [
      ...state.doc.polylines.filter((l) => state.selectedId ? l.id === state.selectedId : true),
      ...state.doc.polygons.filter((p) => state.selectedId ? p.id === state.selectedId : p.points.length < 160),
    ];
    for (const feat of pools) {
      if (targetIds.length && !targetIds.includes(feat.id)) continue;
      for (let i = 0; i < feat.points.length; i++) {
        if (Math.hypot(feat.points[i][0] - mx, feat.points[i][1] - my) <= tol) {
          return { feat, index: i };
        }
      }
    }
    return null;
  }

  bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !/input|textarea|select/i.test(e.target?.tagName || '')) {
        this.spaceDown = true;
        this.overlayCanvas.style.cursor = 'grab';
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.overlayCanvas.style.cursor = 'default';
      }
    });

    this.stageEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      state.zoom = clamp(Math.round(state.zoom * factor * 100) / 100, 0.12, 3.6);
      this.applyTransform();
    }, { passive: false });

    this.overlayCanvas.addEventListener('pointerdown', (e) => {
      this.overlayCanvas.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // Two-finger pinch-to-zoom & pan on Android/touch screens
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.dragMode = 'pinch';
        this.activeDrawPoints = [];
        this.pinchStart = {
          dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
          cx: (pts[0].x + pts[1].x) * 0.5,
          cy: (pts[0].y + pts[1].y) * 0.5,
          zoom: state.zoom,
          panX: state.panX,
          panY: state.panY,
        };
        return;
      }

      const [mx, my] = this.clientToMap(e.clientX, e.clientY);

      // Compare split slider drag
      if (state.compareActive && Math.abs(mx - state.doc.width * state.compareSplit) < 18 && this.spaceDown === false && state.phase === 'filter') {
        this.dragMode = 'compare';
        return;
      }

      if (this.spaceDown || e.button === 1) {
        this.dragMode = 'pan';
        this.dragStartClient = [e.clientX, e.clientY];
        this.dragStartPan = [state.panX, state.panY];
        this.overlayCanvas.style.cursor = 'grabbing';
        return;
      }

      const tool = state.activeTool;

      if (tool === 'eraser') {
        const hit = this.hitTest(mx, my);
        if (hit) {
          pushHistory();
          state.doc.polygons = state.doc.polygons.filter((x) => x.id !== hit);
          state.doc.polylines = state.doc.polylines.filter((x) => x.id !== hit);
          state.doc.points = state.doc.points.filter((x) => x.id !== hit);
          state.doc.labels = state.doc.labels.filter((x) => x.id !== hit);
          if (state.selectedId === hit) state.selectedId = null;
          this.renderFull();
          emit('ui');
          this.onToast?.('Element entfernt.', 'info');
        }
        return;
      }

      if (tool === 'vertices') {
        const vHit = this.hitTestVertex(mx, my);
        if (vHit) {
          pushHistory();
          this.dragMode = 'vertex';
          this.dragVertex = vHit;
          state.selectedId = vHit.feat.id;
          emit('ui');
          return;
        }
        const hit = this.hitTest(mx, my);
        state.selectedId = hit;
        this.renderOverlay();
        emit('ui');
        return;
      }

      if (tool === 'select' || state.phase !== 'edit') {
        // Check ornaments first so Cartouche & Compass Rose can be dragged directly
        const cart = state.doc.ornaments?.cartouche;
        if (cart?.visible !== false && cart && Math.abs(mx - cart.x) <= (cart.width || 224) * 0.5 && Math.abs(my - cart.y) <= (cart.height || 122) * 0.5) {
          this.dragMode = 'ornament';
          this.dragOrnamentKey = 'cartouche';
          this.dragStartMap = [mx, my];
          this.dragOriginal = { x: cart.x, y: cart.y };
          this.hasPushedMove = false;
          return;
        }
        const cmp = state.doc.ornaments?.compass;
        if (cmp?.visible !== false && cmp && Math.hypot(mx - cmp.x, my - cmp.y) <= (cmp.radius || 42) + 8) {
          this.dragMode = 'ornament';
          this.dragOrnamentKey = 'compass';
          this.dragStartMap = [mx, my];
          this.dragOriginal = { x: cmp.x, y: cmp.y };
          this.hasPushedMove = false;
          return;
        }
        const hit = this.hitTest(mx, my);
        if (!hit && e.pointerType === 'touch') {
          // One-finger pan on empty canvas for touch devices
          this.dragMode = 'pan';
          this.dragStartClient = [e.clientX, e.clientY];
          this.dragStartPan = [state.panX, state.panY];
          this.touchPanMoved = false;
          this.touchTapClearsSelection = Boolean(state.selectedId);
          return;
        }
        state.selectedId = hit;
        if (hit) {
          const found = findFeatureById(hit);
          if (found) {
            this.dragMode = 'move';
            this.dragStartMap = [mx, my];
            this.dragOriginal = JSON.parse(JSON.stringify(found.item));
            this.hasPushedMove = false;
          }
        }
        this.renderOverlay();
        emit('ui');
        return;
      }

      // Painting / Creation tools
      const cat = ELEMENT_CATALOG[tool];
      if (!cat) return;

      if (cat.geometry === 'point') {
        pushHistory();
        if (tool === 'label') {
          const text = state.toolOptions.labelText || 'Region';
          const newLbl = { id: makeId('lbl'), text, role: 'region', x: mx, y: my, fontSize: 16, tracking: 3 };
          state.doc.labels.push(newLbl);
          state.selectedId = newLbl.id;
        } else {
          const newPt = {
            id: makeId('pt'),
            kind: tool,
            name: ['ship', 'sea_monster'].includes(tool) ? '' : (state.toolOptions.labelText || cat.label),
            x: mx,
            y: my,
            seed: Math.floor(Math.random() * 9999),
            props: { ...cat.defaultProps, ...(tool === 'peak' ? { snow: state.toolOptions.snowPeak } : {}) },
          };
          state.doc.points.push(newPt);
          state.selectedId = newPt.id;
        }
        this.renderFull();
        emit('ui');
        return;
      }

      // Polygon or Polyline freehand stroke
      this.dragMode = 'draw';
      this.activeDrawPoints = [[mx, my]];
      this.renderOverlay();
    });

    this.overlayCanvas.addEventListener('pointermove', (e) => {
      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (this.dragMode === 'pinch' && this.activePointers.size >= 2 && this.pinchStart) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const cx = (pts[0].x + pts[1].x) * 0.5;
        const cy = (pts[0].y + pts[1].y) * 0.5;
        state.zoom = clamp(Math.round(this.pinchStart.zoom * (dist / this.pinchStart.dist) * 100) / 100, 0.12, 3.6);
        state.panX = this.pinchStart.panX + (cx - this.pinchStart.cx);
        state.panY = this.pinchStart.panY + (cy - this.pinchStart.cy);
        this.applyTransform();
        return;
      }

      const [mx, my] = this.clientToMap(e.clientX, e.clientY);
      this.onCoords?.(Math.round(mx), Math.round(my));

      if (this.dragMode === 'compare') {
        state.compareSplit = clamp(mx / state.doc.width, 0.04, 0.96);
        this.applyFiltersOnly();
        return;
      }

      if (this.dragMode === 'pan' && this.dragStartClient) {
        const panDx = e.clientX - this.dragStartClient[0];
        const panDy = e.clientY - this.dragStartClient[1];
        if (Math.hypot(panDx, panDy) > 4) this.touchPanMoved = true;
        state.panX = this.dragStartPan[0] + panDx;
        state.panY = this.dragStartPan[1] + panDy;
        this.applyTransform();
        return;
      }

      if (this.dragMode === 'vertex' && this.dragVertex) {
        this.dragVertex.feat.points[this.dragVertex.index] = [clamp(mx, 0, state.doc.width), clamp(my, 0, state.doc.height)];
        this.renderOverlay();
        return;
      }

      if (this.dragMode === 'ornament' && this.dragOrnamentKey && this.dragOriginal) {
        const dx = mx - this.dragStartMap[0];
        const dy = my - this.dragStartMap[1];
        if (!this.hasPushedMove && Math.hypot(dx, dy) > 3) {
          pushHistory();
          this.hasPushedMove = true;
        }
        if (this.hasPushedMove && state.doc.ornaments?.[this.dragOrnamentKey]) {
          state.doc.ornaments[this.dragOrnamentKey].x = clamp(Math.round(this.dragOriginal.x + dx), 60, state.doc.width - 60);
          state.doc.ornaments[this.dragOrnamentKey].y = clamp(Math.round(this.dragOriginal.y + dy), 50, state.doc.height - 50);
          this.renderFull();
        }
        return;
      }

      if (this.dragMode === 'move' && state.selectedId && this.dragOriginal) {
        const dx = mx - this.dragStartMap[0];
        const dy = my - this.dragStartMap[1];
        if (!this.hasPushedMove && Math.hypot(dx, dy) > 3) {
          pushHistory();
          this.hasPushedMove = true;
        }
        const found = findFeatureById(state.selectedId);
        if (found && this.hasPushedMove) {
          if (found.collection === 'points') {
            found.item.x = Math.round((this.dragOriginal.x + dx) * 10) / 10;
            found.item.y = Math.round((this.dragOriginal.y + dy) * 10) / 10;
          } else if (found.collection === 'labels') {
            found.item.x = this.dragOriginal.x + dx;
            found.item.y = this.dragOriginal.y + dy;
            if (this.dragOriginal.path) {
              found.item.path = this.dragOriginal.path.map(([px, py]) => [px + dx, py + dy]);
            }
          } else {
            found.item.points = this.dragOriginal.points.map(([px, py]) => [px + dx, py + dy]);
          }
          this.renderOverlay();
        }
        return;
      }

      if (this.dragMode === 'draw') {
        const last = this.activeDrawPoints[this.activeDrawPoints.length - 1];
        if (!last || Math.hypot(mx - last[0], my - last[1]) > 7) {
          this.activeDrawPoints.push([mx, my]);
          this.renderOverlay();
        }
        return;
      }

      // Passive hover update
      if (state.showVectorOverlay || state.phase === 'edit') {
        const hov = this.hitTest(mx, my);
        if (hov !== state.hoveredId) {
          state.hoveredId = hov;
          this.renderOverlay();
        }
      }
    });

    const finishDrag = (e) => {
      if (e?.pointerId !== undefined) this.activePointers.delete(e.pointerId);
      if (this.dragMode === 'pinch') {
        if (this.activePointers.size < 2) {
          this.dragMode = null;
          this.pinchStart = null;
        }
        return;
      }
      if (this.dragMode === 'pan') {
        this.overlayCanvas.style.cursor = this.spaceDown ? 'grab' : 'default';
        if (this.touchTapClearsSelection && !this.touchPanMoved) {
          state.selectedId = null;
          this.renderOverlay();
          emit('ui');
        }
        this.touchTapClearsSelection = false;
        this.touchPanMoved = false;
      } else if (this.dragMode === 'vertex' || (this.dragMode === 'move' && this.hasPushedMove)) {
        this.renderFull();
        emit('ui');
      } else if (this.dragMode === 'ornament' && this.hasPushedMove) {
        this.renderFull();
      } else if (this.dragMode === 'draw') {
        this.commitDrawStroke();
      }
      this.dragMode = null;
      this.dragOrnamentKey = null;
      this.dragVertex = null;
      this.dragOriginal = null;
      this.hasPushedMove = false;
    };

    this.overlayCanvas.addEventListener('pointerup', finishDrag);
    this.overlayCanvas.addEventListener('pointercancel', finishDrag);

    window.addEventListener('resize', () => {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame(() => this.fitToViewport());
    });
  }

  commitDrawStroke() {
    const pts = this.activeDrawPoints;
    this.activeDrawPoints = [];
    const tool = state.activeTool;
    const cat = ELEMENT_CATALOG[tool];
    if (!cat || pts.length < 2) {
      this.renderOverlay();
      return;
    }

    pushHistory();
    if (cat.geometry === 'polygon') {
      let finalPts;
      if (pts.length < 4) {
        // Click/short tap -> organic brush blob
        const r = state.toolOptions.brushSize || 38;
        finalPts = [];
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const jitter = 0.85 + Math.random() * 0.3;
          finalPts.push([pts[0][0] + Math.cos(a) * r * jitter, pts[0][1] + Math.sin(a) * r * jitter]);
        }
      } else {
        finalPts = smoothPolygon(simplifyPath(pts, 4), 2);
      }
      const newPoly = {
        id: makeId('poly'),
        kind: tool,
        name: cat.label,
        seed: Math.floor(Math.random() * 9999),
        points: finalPts,
        props: {
          ...cat.defaultProps,
          ...(tool === 'forest' ? { subtype: state.toolOptions.forestSubtype || 'mixed' } : {}),
        },
      };
      state.doc.polygons.push(newPoly);
      state.selectedId = newPoly.id;
    } else if (cat.geometry === 'polyline') {
      const simplified = smoothPolyline(simplifyPath(pts, 3.2), 1);
      if (tool === 'curved_label') {
        const newLbl = {
          id: makeId('lbl'),
          text: state.toolOptions.labelText || 'Neue Region',
          role: 'region',
          x: simplified[0][0],
          y: simplified[0][1],
          fontSize: 16,
          tracking: 4,
          path: simplified,
        };
        state.doc.labels.push(newLbl);
        state.selectedId = newLbl.id;
      } else {
        const newLine = {
          id: makeId('line'),
          kind: tool,
          name: cat.label,
          seed: Math.floor(Math.random() * 9999),
          points: simplified,
          props: { ...cat.defaultProps },
        };
        state.doc.polylines.push(newLine);
        state.selectedId = newLine.id;
      }
    }

    this.renderFull();
    emit('ui');
  }

  exportPngDataUrl(scale = 1) {
    const w = Math.round(state.doc.width * scale);
    const h = Math.round(state.doc.height * scale);
    const base = document.createElement('canvas');
    base.width = w;
    base.height = h;
    const bCtx = base.getContext('2d');
    bCtx.scale(scale, scale);
    renderMapToCanvas(bCtx, state.doc, state.activeStyle, { showVectorOverlay: false });

    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    applyMapFilters(out.getContext('2d'), base, state.filters, { compareSplit: null });
    return out.toDataURL('image/png');
  }
}
