import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PLATE_X, posAtTime, timeAtDist, type Coeffs, type Point } from "../../lib/physics";
import { ZONE } from "../../lib/grid";
import { BALL_R, type ZonePass } from "../../lib/zonePass";

// Scene axes match the tunneling 3D: x = side (PlateLocSide sign), y = height, z = ft from the back tip of the plate.
const v3 = (p: Point) => new THREE.Vector3(p.side, p.height, p.dist);
const MID = PLATE_X / 2;

export type ZoneCam = "catcher" | "pitcher" | "side" | "top";
export const ZONE_CAMS: Record<ZoneCam, { label: string; pos: [number, number, number]; target: [number, number, number] }> = {
  catcher: { label: "Catcher", pos: [0, 2.7, -5.2], target: [0, 2.5, 1.2] },
  pitcher: { label: "Pitcher", pos: [0, 3.3, 8.5], target: [0, 2.5, 0.2] },
  side: { label: "Side", pos: [-6.5, 2.7, MID], target: [0, 2.5, MID] },
  top: { label: "Top", pos: [0.001, 8.5, MID], target: [0, 0, MID] },
};

const PENT: [number, number][] = [[-8.5 / 12, PLATE_X], [8.5 / 12, PLATE_X], [8.5 / 12, 8.5 / 12], [0, 0], [-8.5 / 12, 8.5 / 12]];

function dispose(o: THREE.Object3D) {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((y) => y.dispose()); else mat?.dispose();
  });
}

function buildStatic(scene: THREE.Scene) {
  scene.background = new THREE.Color(0x0a1322);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a2230, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 0.8); key.position.set(-4, 10, -6); scene.add(key);
  const dirt = new THREE.Mesh(new THREE.CircleGeometry(4.5, 64), new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 }));
  dirt.rotation.x = -Math.PI / 2; dirt.position.set(0, -0.01, MID); scene.add(dirt);
  const shape = new THREE.Shape(); PENT.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z))); shape.closePath();
  const plate = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({ color: 0xf4f6fa, side: THREE.DoubleSide }));
  plate.rotation.x = Math.PI / 2; plate.position.y = 0.01; scene.add(plate);

  const edge = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  const faint = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 });
  for (const h of [ZONE.bottom, ZONE.top]) {
    const pts = [...PENT, PENT[0]].map(([x, z]) => new THREE.Vector3(x, h, z));
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), edge));
  }
  for (const [x, z] of PENT) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, ZONE.bottom, z), new THREE.Vector3(x, ZONE.top, z)]), faint));
  const walls: number[] = [];
  PENT.forEach(([x1, z1], i) => {
    const [x2, z2] = PENT[(i + 1) % PENT.length], lo = ZONE.bottom, hi = ZONE.top;
    walls.push(x1, lo, z1, x2, lo, z2, x2, hi, z2, x1, lo, z1, x2, hi, z2, x1, hi, z1);
  });
  const wg = new THREE.BufferGeometry(); wg.setAttribute("position", new THREE.Float32BufferAttribute(walls, 3));
  scene.add(new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ color: 0x8fb1d9, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false })));
  const grid = new THREE.LineBasicMaterial({ color: 0xdfe6f0, transparent: true, opacity: 0.18 });
  for (const ft of [2, 4, 6]) {
    const z = PLATE_X + ft;
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-2, 0.005, z), new THREE.Vector3(2, 0.005, z)]), grid));
  }
}

/** One pitch through the 3D strike zone, true to scale: 2.9 in ball, 17 in plate, the part where any of the ball is in the zone in gold, a ball every 2 ms. */
export default function ZoneScene({ coeffs, color, pass, cam }: { coeffs: Coeffs | null; color: string; pass: ZonePass | null; cam: ZoneCam }) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{ cam: THREE.PerspectiveCamera; controls: OrbitControls; dyn: THREE.Group } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const scene = new THREE.Scene(); buildStatic(scene);
    const dyn = new THREE.Group(); scene.add(dyn);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.minDistance = 1.5; controls.maxDistance = 25;
    ctx.current = { cam: camera, controls, dyn };
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    let raf = 0;
    const loop = () => { controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    loop();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); dispose(scene); renderer.dispose(); el.removeChild(renderer.domElement); ctx.current = null; };
  }, []);

  useEffect(() => {
    const c = ctx.current; if (!c) return;
    const p = ZONE_CAMS[cam];
    c.cam.position.set(...p.pos); c.controls.target.set(...p.target); c.controls.update();
  }, [cam]);

  useEffect(() => {
    const c = ctx.current; if (!c) return;
    c.dyn.children.slice().forEach((o) => { c.dyn.remove(o); dispose(o); });
    if (!coeffs) return;
    const t0 = timeAtDist(coeffs, PLATE_X + 7), t1 = timeAtDist(coeffs, -2.5);
    if (t0 == null || t1 == null) return;
    const col = new THREE.Color(color);
    const seg = (a: number, b: number, mat: THREE.Material, r: number) => {
      if (b <= a) return;
      const pts = Array.from({ length: 40 }, (_, i) => v3(posAtTime(coeffs, a + ((b - a) * i) / 39)));
      c.dyn.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, r, 10, false), mat));
    };
    const outMat = new THREE.MeshStandardMaterial({ color: col, transparent: true, opacity: 0.55, roughness: 0.6 });
    const inMat = new THREE.MeshStandardMaterial({ color: 0xeaaa00, emissive: 0x6a4d00, roughness: 0.4 });
    if (pass?.enter && pass.exit) {
      seg(t0, pass.enter.t, outMat, 0.012); seg(pass.enter.t, pass.exit.t, inMat, 0.02); seg(pass.exit.t, t1, outMat, 0.012);
    } else seg(t0, t1, outMat, 0.012);
    const ghost = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, roughness: 0.5, depthWrite: false });
    const g = new THREE.SphereGeometry(BALL_R, 20, 14);
    for (let t = t0; t <= t1; t += 0.002) { const m = new THREE.Mesh(g, ghost); m.position.copy(v3(posAtTime(coeffs, t))); c.dyn.add(m); }
    const mark = (pt: Point, hex: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 24, 16), new THREE.MeshStandardMaterial({ color: hex, roughness: 0.35, emissive: hex, emissiveIntensity: 0.25 }));
      m.position.copy(v3(pt)); c.dyn.add(m);
    };
    if (pass && !pass.enter) mark(pass.closest.p, 0xef5350);
    if (pass?.enter) mark(pass.enter.p, 0x66bb6a);
    if (pass?.exit) mark(pass.exit.p, 0xef5350);
    const front = timeAtDist(coeffs, PLATE_X);
    if (front != null) mark(posAtTime(coeffs, front), 0xf4f6fa);
  }, [coeffs, color, pass]);

  return <div ref={host} className="zs-canvas" />;
}
