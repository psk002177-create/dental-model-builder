import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, Group, LineBasicMaterial, LineLoop,
  Mesh, MeshStandardMaterial, Plane, PerspectiveCamera, Raycaster, Scene, Sphere, SphereGeometry, Vector2, Vector3, WebGLRenderer,
  Box3, InstancedMesh, Matrix4, MeshBasicMaterial, MOUSE,
} from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh';
import type { IndexedMesh, Vec3 } from '../geom/mesh';
import type { Hit, Interaction, ViewportLike } from './viewport-types';

(BufferGeometry.prototype as unknown as { computeBoundsTree: unknown }).computeBoundsTree = computeBoundsTree;
Mesh.prototype.raycast = acceleratedRaycast;

export class Viewport implements ViewportLike {
  interaction: Interaction | null = null;
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(35, 1, 0.1, 2000);
  private controls: TrackballControls;
  private meshes = new Map<string, Mesh>();
  private overlays = new Map<string, Group>();
  private clip: Plane[] = [];
  private ray = new Raycaster();
  private movable: Set<string> = new Set();
  private onMoved: ((id: string, delta: Vec3) => void) | null = null;

  private display = new Map<string, { on: boolean; fade: number }>();

  setDisplay(id: string, d: { on: boolean; fade: number }) {
    this.display.set(id, { ...d });
    const m = this.meshes.get(id);
    if (m) this.applyDisplay(m);
  }

  private applyDisplay(m: Mesh) {
    const d = this.display.get(m.userData.id as string) ?? { on: true, fade: 0 };
    const mat = m.material as MeshStandardMaterial;
    const op = (m.userData.baseOpacity as number) * (1 - d.fade);
    m.visible = d.on && op > 0.02;
    mat.opacity = op;
    mat.transparent = op < 1;
    mat.depthWrite = op >= 1;
    mat.needsUpdate = true;
  }

  setMovable(ids: string[] | null, onMoved: ((id: string, delta: Vec3) => void) | null) {
    this.movable = new Set(ids ?? []);
    this.onMoved = onMoved;
  }

  private rayFrom(ev: PointerEvent | MouseEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.camera);
    return this.ray.ray;
  }

  constructor(private host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.localClippingEnabled = true;
    this.scene.background = new Color(0xf3f4f6);
    host.append(this.renderer.domElement);
    this.scene.add(new AmbientLight(0xffffff, 0.6));
    const key = new DirectionalLight(0xffffff, 1.6);
    this.camera.add(key);
    key.position.set(1, 1, 2);
    this.scene.add(this.camera);
    // free rotation in every direction (no stop at the top/bottom like an orbit camera), as in dental CAD
    this.controls = new TrackballControls(this.camera, this.renderer.domElement);
    // right = rotate, wheel button = pan, wheel = zoom; left is free for moving scans and picking
    this.controls.mouseButtons = { LEFT: -1 as unknown as MOUSE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
    this.controls.rotateSpeed = 3;
    this.controls.panSpeed = 0.8;
    this.controls.staticMoving = true; // stops where the mouse stops, no drifting
    this.controls.keys = ['', '', '']; // A/S/D must not change what the mouse does while typing in the panel
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.bindPointer();
    this.renderer.setAnimationLoop(() => { this.controls.update(); this.renderer.render(this.scene, this.camera); });
  }

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.controls.handleResize();
  }

  setMesh(id: string, m: IndexedMesh | null, color = 0xdddddd, opacity = 1, creased = false) {
    const old = this.meshes.get(id);
    // same scan already shown: keep its GPU buffers and BVH (rebuilding costs ~0.5s per 1M triangles)
    if (old && m && old.userData.src === m) {
      const mat = old.material as MeshStandardMaterial;
      mat.color.setHex(color);
      old.userData.baseOpacity = opacity;
      this.applyDisplay(old);
      return;
    }
    if (old) { this.scene.remove(old); old.geometry.dispose(); this.meshes.delete(id); }
    if (!m) return;
    let g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(m.positions, 3));
    g.setIndex(new BufferAttribute(m.indices, 1));
    g.computeVertexNormals();
    if (creased) g = toCreasedNormals(g, (35 * Math.PI) / 180);
    (g as unknown as { computeBoundsTree(): void }).computeBoundsTree();
    const mat = new MeshStandardMaterial({ color, roughness: 0.65, side: DoubleSide, transparent: opacity < 1, opacity, clippingPlanes: this.clip,
      // nudge the surface back in depth so a line lying exactly on it still shows
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
    const mesh = new Mesh(g, mat);
    mesh.userData.id = id;
    mesh.userData.src = m;
    mesh.userData.baseOpacity = opacity;
    this.applyDisplay(mesh);
    this.meshes.set(id, mesh);
    this.scene.add(mesh);
  }

  /** Remove everything shown (meshes, lines, points): used when another case is opened. */
  clearAll() {
    for (const id of [...this.meshes.keys()]) this.setMesh(id, null);
    for (const [id, g] of [...this.overlays]) { this.scene.remove(g); g.traverse((o) => (o as Mesh).geometry?.dispose()); this.overlays.delete(id); }
  }

  private overlay(id: string) {
    const old = this.overlays.get(id);
    if (old) { this.scene.remove(old); old.traverse((o) => (o as Mesh).geometry?.dispose()); }
    const g = new Group();
    this.overlays.set(id, g);
    this.scene.add(g);
    return g;
  }

  setPoints(id: string, pts: Vec3[], color: number, size = 0.5) {
    const g = this.overlay(id);
    if (!pts.length) return;
    // visible points solid; points hidden behind the model only faintly, so front and back can be told apart
    for (const hidden of [false, true]) {
      const mat = hidden
        ? new MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.15, depthWrite: false })
        : new MeshBasicMaterial({ color });
      const inst = new InstancedMesh(new SphereGeometry(size, 12, 8), mat, pts.length);
      inst.renderOrder = hidden ? 9 : 10;
      pts.forEach((p, i) => inst.setMatrixAt(i, new Matrix4().makeTranslation(p[0], p[1], p[2])));
      g.add(inst);
    }
  }

  setLoop(id: string, pts: Vec3[], color: number) {
    const g = this.overlay(id);
    if (pts.length < 2) return;
    const geo = new BufferGeometry().setFromPoints(pts.map((p) => new Vector3(...p)));
    // the part of the line on the visible surface is drawn solid; the part behind the model only faintly
    const front = new LineLoop(geo, new LineBasicMaterial({ color }));
    front.renderOrder = 9;
    const back = new LineLoop(geo, new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.12, depthWrite: false }));
    back.renderOrder = 8;
    g.add(back, front);
  }

  setClip(plane: { point: Vec3; normal: Vec3 } | null) {
    this.clip.length = 0;
    if (plane) this.clip.push(new Plane().setFromNormalAndCoplanarPoint(new Vector3(...plane.normal), new Vector3(...plane.point)));
    for (const m of this.meshes.values()) (m.material as MeshStandardMaterial).needsUpdate = true;
  }

  fit() {
    const box = new Box3();
    for (const m of this.meshes.values()) box.expandByObject(m);
    if (box.isEmpty()) return;
    const s = box.getBoundingSphere(new Sphere());
    // keep near/far around the scan so models far from the origin or very large never get clipped away
    this.camera.near = Math.max(0.01, s.radius / 1000);
    this.camera.far = s.radius * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(s.center);
    this.camera.position.copy(s.center).add(new Vector3(0, -s.radius * 2.2, s.radius * 1.6));
    this.camera.up.set(0, 0, 1);
    this.controls.update();
  }

  fitFrom(dir: Vec3, up: Vec3) {
    this.fit();
    const d = new Vector3(...dir).normalize();
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.camera.position.copy(this.controls.target).addScaledVector(d, dist);
    this.camera.up.set(...up);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  viewProj(): number[] {
    this.camera.updateMatrixWorld();
    return Array.from(new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).elements);
  }

  toScreen(ev: PointerEvent | MouseEvent): [number, number] {
    const r = this.renderer.domElement.getBoundingClientRect();
    return [((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1];
  }

  private lasso: SVGSVGElement | null = null;
  setLasso(pts: [number, number][] | null) {
    if (!this.lasso) {
      const ns = 'http://www.w3.org/2000/svg';
      this.lasso = document.createElementNS(ns, 'svg');
      this.lasso.setAttribute('viewBox', '-1 -1 2 2');
      this.lasso.setAttribute('preserveAspectRatio', 'none');
      this.lasso.setAttribute('class', 'lasso');
      this.lasso.append(document.createElementNS(ns, 'polygon'));
      this.host.append(this.lasso);
    }
    const poly = this.lasso.firstChild as SVGPolygonElement;
    this.lasso.style.display = pts && pts.length > 1 ? '' : 'none';
    poly.setAttribute('points', (pts ?? []).map(([x, y]) => `${x},${-y}`).join(' '));
  }

  screenDistance(ev: PointerEvent | MouseEvent, p: Vec3) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new Vector3(...p).project(this.camera);
    return Math.hypot((v.x + 1) / 2 * r.width + r.left - ev.clientX, (1 - v.y) / 2 * r.height + r.top - ev.clientY);
  }

  private pick(ev: PointerEvent | MouseEvent): Hit | null {
    this.rayFrom(ev);
    (this.ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
    const only = this.interaction?.pickable?.() ?? null;
    const targets = [...this.meshes.values()].filter((m) => m.visible && (!only || only.includes(m.userData.id as string)));
    const hits = this.ray.intersectObjects(targets, false)
      .filter((h) => !this.clip.length || this.clip[0].distanceToPoint(h.point) >= 0);
    if (!hits.length) return null;
    const h = hits[0];
    return { id: h.object.userData.id, point: [h.point.x, h.point.y, h.point.z] };
  }

  private bindPointer() {
    const c = this.renderer.domElement;
    let dragging = false, downAt: [number, number] | null = null, rightAt: [number, number] | null = null;
    let move: { mesh: Mesh; plane: Plane; start: Vector3 } | null = null;
    c.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) { rightAt = [ev.clientX, ev.clientY]; return; }
      if (ev.button !== 0) return;
      downAt = [ev.clientX, ev.clientY];
      const hit = this.pick(ev);
      if (this.interaction?.down?.(hit, ev)) {
        dragging = true;
        c.setPointerCapture(ev.pointerId);
        return;
      }
      if (hit && this.movable.has(hit.id)) {
        const mesh = this.meshes.get(hit.id)!;
        const start = new Vector3(...hit.point);
        const normal = this.camera.getWorldDirection(new Vector3());
        move = { mesh, start, plane: new Plane().setFromNormalAndCoplanarPoint(normal, start) };
        c.setPointerCapture(ev.pointerId);
      }
    });
    c.addEventListener('pointermove', (ev) => {
      if (dragging) { this.interaction?.move?.(this.pick(ev), ev); return; }
      if (move) {
        const p = this.rayFrom(ev).intersectPlane(move.plane, new Vector3());
        if (p) move.mesh.position.copy(p.sub(move.start));
      }
    });
    c.addEventListener('pointerup', (ev) => {
      if (dragging) { dragging = false; this.interaction?.up?.(); return; }
      if (move) {
        const d = move.mesh.position.clone();
        const id = move.mesh.userData.id as string;
        move.mesh.position.set(0, 0, 0);
        move = null;
        if (d.length() > 1e-6) { this.onMoved?.(id, [d.x, d.y, d.z]); return; }
      }
      if (ev.button === 0 && downAt && Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) < 4) {
        const h = this.pick(ev);
        if (h) this.interaction?.click?.(h);
      }
    });
    // right button rotates; only a right click without dragging counts as a context action (e.g. delete a point)
    c.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const still = rightAt && Math.hypot(ev.clientX - rightAt[0], ev.clientY - rightAt[1]) < 4;
      rightAt = null;
      if (still && this.interaction?.context) this.interaction.context(this.pick(ev), ev);
    });
  }
}
