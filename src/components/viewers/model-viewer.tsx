"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Box, Grid3x3, Maximize2, RotateCcw } from "lucide-react";
import { PARSE_LIMIT, Toolbar, ToolButton, ViewerError, ViewerLoading, requestFullscreen, useFileBytes, type ViewerProps } from "./common";
import { extOf } from "@/lib/shared/file-types";

type OcctMesh = {
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index?: { array: number[] };
  color?: [number, number, number];
};
type Occt = {
  ReadStepFile: (b: Uint8Array, p: unknown) => { success: boolean; meshes: OcctMesh[] };
  ReadIgesFile: (b: Uint8Array, p: unknown) => { success: boolean; meshes: OcctMesh[] };
  ReadBrepFile: (b: Uint8Array, p: unknown) => { success: boolean; meshes: OcctMesh[] };
};

/** FreeCAD .FCStd is a zip; the solid lives in "<Object>.Shape.brp" (BREP). TechDraw
 *  dimension geometry (SavedGeometry) is skipped. A PartDesign Body already contains
 *  its features, so when Body shapes exist only those are used. */
async function fcstdShapes(buf: ArrayBuffer): Promise<Uint8Array[]> {
  const { unzipSync } = await import("fflate");
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => /\.Shape\.brp$/i.test(f.name) });
  const names = Object.keys(files);
  const bodies = names.filter((n) => /^Body\d*\.Shape\.brp$/i.test(n));
  return (bodies.length ? bodies : names).map((n) => files[n]);
}

let occtPromise: Promise<Occt> | null = null;
function loadOcct(): Promise<Occt> {
  if (occtPromise) return occtPromise;
  occtPromise = new Promise((resolve, reject) => {
    const w = window as unknown as { occtimportjs?: (o: unknown) => Promise<Occt> };
    const ready = () => w.occtimportjs!({ locateFile: (f: string) => `/vendor/occt/${f}` }).then(resolve, reject);
    if (w.occtimportjs) return ready();
    const s = document.createElement("script");
    s.src = "/vendor/occt/occt-import-js.js";
    s.onload = ready;
    s.onerror = () => reject(new Error("Could not load the STEP parser"));
    document.head.appendChild(s);
  });
  return occtPromise;
}

async function buildObject(kind: string, name: string, buf: ArrayBuffer): Promise<THREE.Object3D> {
  const material = () => new THREE.MeshStandardMaterial({ color: 0xb8bcc8, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });
  if (kind === "stl") {
    const geo = new STLLoader().parse(buf);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material());
  }
  if (kind === "obj") {
    const obj = new OBJLoader().parse(new TextDecoder().decode(buf));
    obj.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).material = material();
    });
    return obj;
  }
  if (kind === "gltf") {
    // A .gltf can point at other URLs; only inline data may load, never the network.
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => (url.startsWith("data:") || url.startsWith("blob:") ? url : "data:,"));
    const gltf = await new GLTFLoader(manager).parseAsync(buf, "");
    return gltf.scene;
  }
  // STEP / IGES via OpenCascade (WASM)
  const occt = await loadOcct();
  const bytes = new Uint8Array(buf);
  const ext = extOf(name);
  let res: { success: boolean; meshes: OcctMesh[] };
  if (ext === "fcstd") {
    const shapes = await fcstdShapes(buf);
    const parts = shapes.map((b) => occt.ReadBrepFile(b, null)).filter((r) => r.success);
    res = { success: parts.length > 0, meshes: parts.flatMap((r) => r.meshes) };
  } else if (ext === "brep" || ext === "brp") res = occt.ReadBrepFile(bytes, null);
  else res = ext === "iges" || ext === "igs" ? occt.ReadIgesFile(bytes, null) : occt.ReadStepFile(bytes, null);
  if (!res.success || !res.meshes.length) throw new Error("The CAD file has no tessellatable geometry or could not be parsed");
  const group = new THREE.Group();
  for (const m of res.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute("normal", new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    else g.computeVertexNormals();
    if (m.index) g.setIndex(new THREE.Uint32BufferAttribute(Uint32Array.from(m.index.array), 1));
    const mat = material();
    if (m.color) mat.color.setRGB(m.color[0], m.color[1], m.color[2]);
    group.add(new THREE.Mesh(g, mat));
  }
  return group;
}

export default function ModelViewer({ src, file, kind }: ViewerProps & { kind: "stl" | "obj" | "gltf" | "step" }) {
  const tooBig = file.size !== null && file.size > PARSE_LIMIT;
  const { data, error, loading } = useFileBytes(tooBig ? "" : src);
  const mountRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const api = useRef<{ reset: () => void; wire: (on: boolean) => void; zUp: (on: boolean) => void } | null>(null);
  const [stats, setStats] = useState<{ meshes: number; triangles: number; size: string } | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [wire, setWire] = useState(false);
  const [zUp, setZUp] = useState(false);

  useEffect(() => {
    if (!data || !mountRef.current) return;
    const mount = mountRef.current;
    let disposed = false;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setClearColor(0xf3f4f7);
    mount.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e7);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8fa5, 1.6));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(1, 2, 3);
    scene.add(dir);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    resize();

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };

    (async () => {
      const obj = await buildObject(kind, file.name, data);
      if (disposed) return;
      // A holder lets "Z up" turn the model without touching its own transforms.
      const holder = new THREE.Group();
      holder.add(obj);
      scene.add(holder);
      const grid = new THREE.GridHelper(1, 20, 0xc9cdd6, 0xe3e6ec);
      scene.add(grid);
      let radius = 1;
      let size = new THREE.Vector3();
      const place = (zUp: boolean) => {
        holder.position.set(0, 0, 0);
        holder.rotation.set(zUp ? -Math.PI / 2 : 0, 0, 0);
        holder.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(holder);
        size = box.getSize(new THREE.Vector3());
        holder.position.copy(box.getCenter(new THREE.Vector3())).negate();
        radius = Math.max(size.x, size.y, size.z) || 1;
        grid.scale.setScalar(radius * 2);
        grid.position.y = -size.y / 2;
      };
      place(false);
      const reset = () => {
        camera.position.set(radius * 1.2, radius * 0.9, radius * 1.6);
        camera.near = radius / 1000;
        camera.far = radius * 100;
        camera.updateProjectionMatrix();
        controls.target.set(0, 0, 0);
        controls.update();
      };
      reset();
      let meshes = 0;
      let tris = 0;
      obj.traverse((c) => {
        const m = c as THREE.Mesh;
        if (!m.isMesh) return;
        meshes++;
        const g = m.geometry as THREE.BufferGeometry;
        tris += g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
      });
      api.current = {
        reset,
        zUp: (on) => {
          place(on);
          reset();
        },
        wire: (on) =>
          obj.traverse((c) => {
            const m = c as THREE.Mesh;
            if (m.isMesh) ([] as THREE.Material[]).concat(m.material).forEach((mat) => ((mat as THREE.MeshStandardMaterial).wireframe = on));
          }),
      };
      setStats({ meshes, triangles: Math.round(tris), size: `${size.x.toPrecision(4)} × ${size.y.toPrecision(4)} × ${size.z.toPrecision(4)}` });
      loop();
    })().catch((e: Error) => !disposed && setBuildError(e.message || "Could not render this model"));

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      scene.traverse((c) => {
        const m = c as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          ([] as THREE.Material[]).concat(m.material).forEach((mat) => mat.dispose());
        }
      });
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, [data, kind, file.name]);

  if (tooBig) return <ViewerError message="This model is too large to render in the browser." />;
  if (error || buildError) {
    const hint = kind === "gltf" && extOf(file.name) === "gltf" ? " A .gltf that references separate .bin/texture files can't be assembled from a single file; a .glb works." : "";
    return <ViewerError message={(error ?? buildError!) + hint} />;
  }
  return (
    <div ref={hostRef} className="flex h-full flex-col">
      <Toolbar>
        <ToolButton title="Reset view" onClick={() => api.current?.reset()}>
          <RotateCcw className="h-4 w-4" />
        </ToolButton>
        <ToolButton
          title="Wireframe"
          active={wire}
          onClick={() => {
            setWire((w) => !w);
            api.current?.wire(!wire);
          }}
        >
          <Grid3x3 className="h-4 w-4" />
        </ToolButton>
        <ToolButton
          title="Z up (for models drawn with Z as the vertical axis)"
          active={zUp}
          onClick={() => {
            setZUp((z) => !z);
            api.current?.zUp(!zUp);
          }}
        >
          <span className="px-0.5 text-[11.5px] font-semibold">Z↑</span>
        </ToolButton>
        <ToolButton title="Full screen" onClick={() => requestFullscreen(hostRef.current)}>
          <Maximize2 className="h-4 w-4" />
        </ToolButton>
        <span className="ml-2 text-[12px] text-ink-500">Drag to orbit · scroll to zoom · right-drag to pan</span>
        {stats && (
          <span className="tnum ml-auto flex items-center gap-1.5 text-[12px] text-ink-500">
            <Box className="h-3.5 w-3.5" /> {stats.meshes} mesh{stats.meshes === 1 ? "" : "es"} · {stats.triangles.toLocaleString()} triangles · bbox {stats.size}
          </span>
        )}
      </Toolbar>
      <div className="relative min-h-0 flex-1">
        <div ref={mountRef} className="absolute inset-0" />
        {(loading || !stats) && (
          <div className="absolute inset-0 bg-ink-50">
            <ViewerLoading label={kind === "step" ? "Tessellating CAD geometry…" : "Loading model…"} />
          </div>
        )}
      </div>
    </div>
  );
}
