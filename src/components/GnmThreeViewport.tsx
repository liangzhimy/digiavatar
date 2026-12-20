import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { OpenLabShaderMode } from '../types/gnmLab.js';
import type { HeadPoseDeg } from '../utils/gnmOpenLabDrivers.js';

export interface GnmThreeViewportHandle {
  resetCamera: () => void;
  getPoseDeg: () => HeadPoseDeg;
  captureSnapshotDataUrl: () => string | null;
}

interface GnmThreeViewportProps {
  glbUrl: string | null;
  shaderMode: OpenLabShaderMode;
  expressionWeights: Record<string, number>;
  /**
   * Optional programmatic head rotation driven by Webcam Puppet or Talking Avatar.
   * Applied on top of the head mesh cleanly while still allowing OrbitControls zoom/pan.
   */
  drivenPoseDeg?: HeadPoseDeg | null;
  /**
   * Idle breathing & occasional blink when no live driver is active.
   */
  enableIdleAlive?: boolean;
  onCameraPoseChange?: (pose: HeadPoseDeg) => void;
  onLoaded?: (info: { targetNames: string[]; vertexCount: number }) => void;
  onError?: (msg: string) => void;
}

function clampDeg(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v * 10) / 10));
}

function buildMaterialForMode(mode: OpenLabShaderMode): THREE.Material {
  switch (mode) {
    case 'clay':
      return new THREE.MeshStandardMaterial({
        color: new THREE.Color('#c9c5c0'),
        roughness: 0.78,
        metalness: 0.02,
      });
    case 'normal':
      return new THREE.MeshNormalMaterial({ flatShading: false });
    case 'depth':
      return new THREE.MeshDepthMaterial();
    case 'wireframe':
      return new THREE.MeshStandardMaterial({
        color: new THREE.Color('#d4b896'),
        roughness: 0.55,
        metalness: 0.08,
        wireframe: true,
      });
    case 'pbr-skin':
    default:
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#e2c3b3'),
        roughness: 0.56,
        metalness: 0.0,
        sheen: 0.25,
        sheenRoughness: 0.7,
        sheenColor: new THREE.Color('#f7dfd4'),
        clearcoat: 0.08,
        clearcoatRoughness: 0.65,
      });
  }
}

export const GnmThreeViewport = React.forwardRef<GnmThreeViewportHandle, GnmThreeViewportProps>(
  function GnmThreeViewport(
    {
      glbUrl,
      shaderMode,
      expressionWeights,
      drivenPoseDeg = null,
      enableIdleAlive = true,
      onCameraPoseChange,
      onLoaded,
      onError,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadErr, setLoadErr] = useState<string | null>(null);

    // Live mutable refs so the 60fps RAF loop reads latest props without re-mounting WebGL
    const weightsRef = useRef<Record<string, number>>(expressionWeights);
    weightsRef.current = expressionWeights;

    const drivenPoseRef = useRef<HeadPoseDeg | null>(drivenPoseDeg);
    drivenPoseRef.current = drivenPoseDeg;

    const idleAliveRef = useRef<boolean>(enableIdleAlive);
    idleAliveRef.current = enableIdleAlive;

    const onPoseChangeRef = useRef(onCameraPoseChange);
    onPoseChangeRef.current = onCameraPoseChange;

    const onLoadedRef = useRef(onLoaded);
    onLoadedRef.current = onLoaded;

    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;

    const sceneStateRef = useRef<{
      renderer: THREE.WebGLRenderer | null;
      scene: THREE.Scene | null;
      camera: THREE.PerspectiveCamera | null;
      controls: OrbitControls | null;
      headGroup: THREE.Group | null;
      headMesh: THREE.Mesh | null;
      targetIndexByName: Map<string, number>;
      currentCameraPose: HeadPoseDeg;
      defaultCamPos: THREE.Vector3;
    }>({
      renderer: null,
      scene: null,
      camera: null,
      controls: null,
      headGroup: null,
      headMesh: null,
      targetIndexByName: new Map(),
      currentCameraPose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
      defaultCamPos: new THREE.Vector3(0, 0.01, 0.56),
    });

    useImperativeHandle(ref, () => ({
      resetCamera: () => {
        const st = sceneStateRef.current;
        if (!st.camera || !st.controls) return;
        st.camera.position.copy(st.defaultCamPos);
        st.controls.target.set(0, 0, 0);
        st.controls.update();
      },
      getPoseDeg: () => {
        const st = sceneStateRef.current;
        const driven = drivenPoseRef.current;
        if (driven) {
          return {
            yawDeg: clampDeg(st.currentCameraPose.yawDeg + driven.yawDeg, -75, 75),
            pitchDeg: clampDeg(st.currentCameraPose.pitchDeg + driven.pitchDeg, -45, 45),
            rollDeg: clampDeg(driven.rollDeg, -40, 40),
          };
        }
        return { ...st.currentCameraPose };
      },
      captureSnapshotDataUrl: () => {
        const st = sceneStateRef.current;
        if (!st.renderer || !st.scene || !st.camera) return null;
        st.renderer.render(st.scene, st.camera);
        return st.renderer.domElement.toDataURL('image/png');
      },
    }));

    // 1. Initialize WebGLRenderer, Scene, Lights, OrbitControls, and RAF loop once
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const width = Math.max(240, container.clientWidth || 560);
      const height = Math.max(240, container.clientHeight || 480);

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: false,
          preserveDrawingBuffer: true,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '浏览器不支持 WebGL 渲染';
        setLoadErr(msg);
        onErrorRef.current?.(msg);
        return;
      }

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#202227');

      const camera = new THREE.PerspectiveCamera(32, width / height, 0.08, 4.0);
      camera.position.copy(sceneStateRef.current.defaultCamPos);

      // Studio 3-point portrait lighting
      const hemi = new THREE.HemisphereLight('#fff8f0', '#383d4a', 0.85);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight('#fff5ea', 1.65);
      keyLight.position.set(-0.6, 0.75, 1.35);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight('#d7e6ff', 0.75);
      fillLight.position.set(1.0, 0.18, 0.85);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight('#ffe4c4', 0.85);
      rimLight.position.set(0.35, 0.85, -1.2);
      scene.add(rimLight);

      const headGroup = new THREE.Group();
      scene.add(headGroup);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.enablePan = false;
      controls.minDistance = 0.32;
      controls.maxDistance = 1.15;
      controls.minPolarAngle = Math.PI * 0.22;
      controls.maxPolarAngle = Math.PI * 0.78;
      controls.target.set(0, 0, 0);
      controls.update();

      sceneStateRef.current.renderer = renderer;
      sceneStateRef.current.scene = scene;
      sceneStateRef.current.camera = camera;
      sceneStateRef.current.controls = controls;
      sceneStateRef.current.headGroup = headGroup;

      let lastReportedYaw = 999;
      let lastReportedPitch = 999;
      let rafId = 0;
      const clock = new THREE.Clock();
      const degToRad = Math.PI / 180;

      const animate = () => {
        rafId = window.requestAnimationFrame(animate);
        const dt = Math.min(0.05, clock.getDelta());
        const elapsed = clock.elapsedTime;
        controls.update();

        // Compute effective head yaw/pitch relative to camera (matching our backend GNM convention:
        // orbiting camera to viewer's right makes head appear turned left -> negative yawDeg)
        const offset = camera.position.clone().sub(controls.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);
        const camYawDeg = clampDeg((-spherical.theta * 180) / Math.PI, -75, 75);
        const camPitchDeg = clampDeg(((spherical.phi - Math.PI / 2) * 180) / Math.PI, -45, 45);
        sceneStateRef.current.currentCameraPose = {
          yawDeg: camYawDeg,
          pitchDeg: camPitchDeg,
          rollDeg: 0,
        };
        if (
          Math.abs(camYawDeg - lastReportedYaw) >= 0.6 ||
          Math.abs(camPitchDeg - lastReportedPitch) >= 0.6
        ) {
          lastReportedYaw = camYawDeg;
          lastReportedPitch = camPitchDeg;
          onPoseChangeRef.current?.({
            yawDeg: camYawDeg,
            pitchDeg: camPitchDeg,
            rollDeg: 0,
          });
        }

        // Apply programmatic head pose (from Webcam Puppet or Talking Avatar) or gentle idle breathing
        const driven = drivenPoseRef.current;
        if (driven) {
          const targetRotY = driven.yawDeg * degToRad;
          const targetRotX = driven.pitchDeg * degToRad;
          const targetRotZ = driven.rollDeg * degToRad;
          const k = Math.min(1, dt * 14);
          headGroup.rotation.y += (targetRotY - headGroup.rotation.y) * k;
          headGroup.rotation.x += (targetRotX - headGroup.rotation.x) * k;
          headGroup.rotation.z += (targetRotZ - headGroup.rotation.z) * k;
        } else {
          const idleY = idleAliveRef.current ? Math.sin(elapsed * 0.7) * 0.025 : 0;
          const idleX = idleAliveRef.current ? Math.sin(elapsed * 1.1) * 0.012 : 0;
          const k = Math.min(1, dt * 8);
          headGroup.rotation.y += (idleY - headGroup.rotation.y) * k;
          headGroup.rotation.x += (idleX - headGroup.rotation.x) * k;
          headGroup.rotation.z += (0 - headGroup.rotation.z) * k;
        }

        // Smoothly interpolate all morph target influences at 60fps
        const mesh = sceneStateRef.current.headMesh;
        if (mesh && mesh.morphTargetInfluences) {
          const targets = weightsRef.current;
          const idxMap = sceneStateRef.current.targetIndexByName;
          const lerpK = Math.min(1, dt * 16);

          // Gentle natural blink when idle & user isn't explicitly setting wink
          let idleBlink = 0;
          if (idleAliveRef.current && !driven) {
            const cycle = elapsed % 4.6;
            if (cycle > 4.4 && cycle < 4.56) {
              idleBlink = Math.sin(((cycle - 4.4) / 0.16) * Math.PI) * 0.85;
            }
          }

          idxMap.forEach((idx, name) => {
            let desired = targets[name] ?? 0;
            if (
              idleBlink > 0 &&
              (name === 'WINK_LEFT' || name === 'WINK_RIGHT') &&
              desired < 0.05
            ) {
              desired = idleBlink;
            }
            const cur = mesh.morphTargetInfluences![idx] ?? 0;
            mesh.morphTargetInfluences![idx] = cur + (desired - cur) * lerpK;
          });
        }

        renderer.render(scene, camera);
      };

      animate();

      const ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width < 10 || rect.height < 10) return;
        camera.aspect = rect.width / rect.height;
        camera.updateProjectionMatrix();
        renderer.setSize(rect.width, rect.height);
      });
      ro.observe(container);

      return () => {
        window.cancelAnimationFrame(rafId);
        ro.disconnect();
        controls.dispose();
        renderer.dispose();
        sceneStateRef.current.renderer = null;
        sceneStateRef.current.scene = null;
        sceneStateRef.current.camera = null;
        sceneStateRef.current.controls = null;
        sceneStateRef.current.headGroup = null;
        sceneStateRef.current.headMesh = null;
      };
    }, []);

    // 2. Load GLB whenever glbUrl changes
    useEffect(() => {
      const st = sceneStateRef.current;
      if (!glbUrl || !st.headGroup) return;

      let cancelled = false;
      setLoading(true);
      setLoadErr(null);

      const loader = new GLTFLoader();
      loader.load(
        glbUrl,
        (gltf) => {
          if (cancelled || !st.headGroup) return;

          // Dispose previous head mesh cleanly
          while (st.headGroup.children.length > 0) {
            const child = st.headGroup.children[0]!;
            st.headGroup.remove(child);
            if ((child as THREE.Mesh).isMesh) {
              const m = child as THREE.Mesh;
              m.geometry.dispose();
              if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
              else m.material.dispose();
            }
          }

          let foundMesh: THREE.Mesh | null = null;
          gltf.scene.traverse((obj) => {
            if (!foundMesh && (obj as THREE.Mesh).isMesh) {
              foundMesh = obj as THREE.Mesh;
            }
          });

          if (!foundMesh) {
            setLoading(false);
            setLoadErr('GLB 模型中未包含有效网格');
            return;
          }

          const mesh = foundMesh as THREE.Mesh;
          mesh.material = buildMaterialForMode(shaderMode);
          mesh.geometry.computeBoundingSphere();

          const idxMap = new Map<string, number>();
          const targetNames: string[] = [];
          if (mesh.morphTargetDictionary) {
            for (const [name, idx] of Object.entries(mesh.morphTargetDictionary)) {
              idxMap.set(name.toUpperCase(), idx);
              targetNames.push(name.toUpperCase());
            }
          } else if (mesh.morphTargetInfluences) {
            const extrasNames = (mesh.userData?.targetNames as string[] | undefined) || [];
            for (let i = 0; i < mesh.morphTargetInfluences.length; i += 1) {
              const n = (extrasNames[i] || `TARGET_${i}`).toUpperCase();
              idxMap.set(n, i);
              targetNames.push(n);
            }
          }

          // Auto-frame camera distance to mesh bounding box
          const box = new THREE.Box3().setFromObject(mesh);
          const size = box.getSize(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z, 0.2);
          st.defaultCamPos.set(0, 0.01, maxDim * 1.95);
          if (st.camera && st.controls) {
            st.camera.position.copy(st.defaultCamPos);
            st.controls.target.set(0, 0, 0);
            st.controls.update();
          }

          st.headGroup.add(mesh);
          st.headMesh = mesh;
          st.targetIndexByName = idxMap;

          const vertexCount = mesh.geometry.attributes.position?.count ?? 0;
          setLoading(false);
          onLoadedRef.current?.({ targetNames, vertexCount });
        },
        undefined,
        (err) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : '加载 3D 头模失败';
          setLoading(false);
          setLoadErr(msg);
          onErrorRef.current?.(msg);
        }
      );

      return () => {
        cancelled = true;
      };
    }, [glbUrl]);

    // 3. Hot-swap shader material without reloading geometry
    useEffect(() => {
      const st = sceneStateRef.current;
      if (!st.headMesh || !st.scene) return;
      const oldMat = st.headMesh.material;
      st.headMesh.material = buildMaterialForMode(shaderMode);
      if (Array.isArray(oldMat)) oldMat.forEach((m) => m.dispose());
      else oldMat.dispose();

      // Match background to channel convention
      if (shaderMode === 'depth') {
        st.scene.background = new THREE.Color('#050507');
      } else if (shaderMode === 'normal') {
        st.scene.background = new THREE.Color('#8080ff');
      } else if (shaderMode === 'clay') {
        st.scene.background = new THREE.Color('#7e8085');
      } else {
        st.scene.background = new THREE.Color('#202227');
      }
    }, [shaderMode]);

    return (
      <div className="open-lab-viewport-wrap" data-testid="gnm-open-lab-viewport">
        <div ref={mountRef} className="open-lab-canvas-host" />
        {loading && (
          <div className="open-lab-viewport-overlay">
            <div className="open-lab-spinner" />
            <span>正在加载本地 3D 头模…</span>
          </div>
        )}
        {loadErr && !loading && (
          <div className="open-lab-viewport-overlay is-error">
            <span>{loadErr}</span>
          </div>
        )}
      </div>
    );
  }
);
