// Portions of this file are Copyright 2021 Google LLC, and licensed under GPL2+. See COPYING.

import { CSSProperties, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ModelContext } from './contexts.ts';
import { Toast } from 'primereact/toast';
import { blurHashToImage, imageToBlurhash, imageToThumbhash, thumbHashToImage } from '../io/image_hashes.ts';

declare global {
 namespace JSX {
  interface IntrinsicElements {
   "model-viewer": any;
  }
 }
}

export const PREDEFINED_ORBITS: [string, number, number][] = [
 ["Diagonal", Math.PI / 4, Math.PI / 4],
 ["Front", 0, Math.PI / 2],
 ["Right", Math.PI / 2, Math.PI / 2],
 ["Back", Math.PI, Math.PI / 2],
 ["Left", -Math.PI / 2, Math.PI / 2],
 ["Top", 0, 0],
 ["Bottom", 0, Math.PI],
];

const BACKGROUND_COLORS = [
 {name: 'Mellangrå', value: '#606060'},
 {name: 'Ljusgrå', value: '#B0B0B0'},
 {name: 'CAD-blå', value: '#34495E'},
 {name: 'Grafit', value: '#303030'},
 {name: 'Vit', value: '#FFFFFF'},
 {name: 'OpenSCAD-gul', value: '#F5E6A8'},
];

const DEFAULT_BACKGROUND = '#606060';
const BACKGROUND_STORAGE_KEY = 'openscad-playground-viewer-background';
const BACKGROUND_EVENT = 'openscad-playground-background-change';

const DIMENSIONS_STORAGE_KEY = 'openscad-playground-show-dimensions';
const DIMENSIONS_EVENT = 'openscad-playground-dimensions-change';

type ModelDimensions = {
 x: number;
 y: number;
 z: number;
};

function getSavedBackground(): string {
 try {
  const saved = localStorage.getItem(BACKGROUND_STORAGE_KEY);

  if (saved && BACKGROUND_COLORS.some(color => color.value === saved)) {
   return saved;
  }
 } catch (error) {
  console.warn('Could not read background preference:', error);
 }

 return DEFAULT_BACKGROUND;
}

function getSavedDimensions(): boolean {
 try {
  return localStorage.getItem(DIMENSIONS_STORAGE_KEY) === 'true';
 } catch (error) {
  console.warn('Could not read dimensions preference:', error);
 }

 return false;
}

function spherePoint(theta: number, phi: number): [number, number, number] {
 return [
  Math.cos(theta) * Math.sin(phi),
  Math.sin(theta) * Math.sin(phi),
  Math.cos(phi),
 ];
}

function euclideanDist(a: [number, number, number], b: [number, number, number]): number {
 const dx = a[0] - b[0];
 const dy = a[1] - b[1];
 const dz = a[2] - b[2];
 return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

const radDist = (a: number, b: number) =>
 Math.min(
  Math.abs(a - b),
  Math.abs(a - b + 2 * Math.PI),
  Math.abs(a - b - 2 * Math.PI)
 );

function getClosestPredefinedOrbitIndex(
 theta: number,
 phi: number
): [number, number, number] {
 const point = spherePoint(theta, phi);
 const points = PREDEFINED_ORBITS.map(([_, t, p]) => spherePoint(t, p));
 const distances = points.map(p => euclideanDist(point, p));

 const radDistances = PREDEFINED_ORBITS.map(
  ([_, ptheta, pphi]) =>
   Math.max(radDist(theta, ptheta), radDist(phi, pphi))
 );

 const [index, dist] = distances.reduce(
  (acc, d, i) => d < acc[1] ? [i, d] : acc,
  [0, Infinity]
 ) as [number, number];

 return [index, dist, radDistances[index]];
}

const originalOrbit = (([name, theta, phi]) =>
 `${theta}rad ${phi}rad auto`
)(PREDEFINED_ORBITS[0]);

export default function ViewerPanel({
 className,
 style
}: {
 className?: string,
 style?: CSSProperties
}) {
 const model = useContext(ModelContext);
 if (!model) throw new Error('No model');

 const state = model.state;

 const [interactionPrompt, setInteractionPrompt] = useState('auto');

 const modelViewerRef = useRef<any>();
 const axesViewerRef = useRef<any>();
 const toastRef = useRef<Toast>(null);

 const [loadedUri, setLoadedUri] = useState<string | undefined>();

 const [cachedImageHash, setCachedImageHash] = useState<
  {hash: string, uri: string} | undefined
 >(undefined);

 const [backgroundColor, setBackgroundColor] = useState(getSavedBackground);

 const [showDimensions, setShowDimensions] = useState(getSavedDimensions);

 const [dimensions, setDimensions] = useState<ModelDimensions | null>(null);

 const modelUri =
  state.output?.displayFileURL ??
  state.output?.outFileURL ??
  '';

 const loaded = loadedUri === modelUri;

 // Listen for background changes from SettingsMenu.
 useEffect(() => {
  const handleBackgroundChange = (event: Event) => {
   const customEvent = event as CustomEvent<{color: string}>;
   const color = customEvent.detail?.color;

   if (BACKGROUND_COLORS.some(item => item.value === color)) {
    setBackgroundColor(color);
   }
  };

  window.addEventListener(BACKGROUND_EVENT, handleBackgroundChange);

  return () => {
   window.removeEventListener(BACKGROUND_EVENT, handleBackgroundChange);
  };
 }, []);

 // Listen for dimensions visibility changes.
 useEffect(() => {
  const handleDimensionsChange = (event: Event) => {
   const customEvent = event as CustomEvent<{visible: boolean}>;

   if (typeof customEvent.detail?.visible === 'boolean') {
    setShowDimensions(customEvent.detail.visible);
   }
  };

  window.addEventListener(DIMENSIONS_EVENT, handleDimensionsChange);

  return () => {
   window.removeEventListener(DIMENSIONS_EVENT, handleDimensionsChange);
  };
 }, []);

 const updateDimensions = useCallback(() => {
  const viewer = modelViewerRef.current;

  if (!viewer || !viewer.loaded || !viewer.getDimensions) {
   setDimensions(null);
   return;
  }

  try {
   const result = viewer.getDimensions();

   if (
    !result ||
    !Number.isFinite(result.x) ||
    !Number.isFinite(result.y) ||
    !Number.isFinite(result.z)
   ) {
    setDimensions(null);
    return;
   }

   // The existing OpenSCAD GLB exporter writes coordinates
   // without unit conversion. Numeric values are treated as mm.
   setDimensions({
    x: result.x,
    y: result.z,
    z: result.y
   });
  } catch (error) {
   console.warn('Could not calculate model dimensions:', error);
   setDimensions(null);
  }
 }, []);

 // Clear old dimensions whenever the model changes.
 useEffect(() => {
  setDimensions(null);
 }, [modelUri]);

 // Update dimensions when enabled for an already loaded model.
 useEffect(() => {
  if (showDimensions && loaded) {
   updateDimensions();
  }
 }, [showDimensions, loaded, updateDimensions]);

 if (state?.preview) {
  let {hash, uri} = cachedImageHash ?? {};

  if (state.preview.blurhash && hash !== state.preview.blurhash) {
   hash = state.preview.blurhash;
   uri = blurHashToImage(hash, 100, 100);
   setCachedImageHash({hash, uri});
  } else if (state.preview.thumbhash && hash !== state.preview.thumbhash) {
   hash = state.preview.thumbhash;
   uri = thumbHashToImage(hash);
   setCachedImageHash({hash, uri});
  }
 } else if (cachedImageHash) {
  setCachedImageHash(undefined);
 }

 const onLoad = useCallback(async (e: any) => {
  setLoadedUri(modelUri);
  console.log('onLoad', e);

  if (!modelViewerRef.current) return;

  updateDimensions();

  const uri = await modelViewerRef.current.toDataURL('image/png', 0.5);
  const preview = {blurhash: await imageToBlurhash(uri)};

  // const preview = {thumbhash: await imageToThumbhash(uri)};

  console.log(preview);

  model?.mutate(s => s.preview = preview);

 }, [model, modelUri, setLoadedUri, updateDimensions, modelViewerRef.current]);

 useEffect(() => {
  if (!modelViewerRef.current) return;

  const element = modelViewerRef.current;
  element.addEventListener('load', onLoad);

  return () => element.removeEventListener('load', onLoad);

 }, [modelViewerRef.current, onLoad]);

 for (const ref of [modelViewerRef, axesViewerRef]) {
  const otherRef = ref === modelViewerRef ? axesViewerRef : modelViewerRef;

  useEffect(() => {
   if (!ref.current) return;

   function handleCameraChange(e: any) {
    if (!otherRef.current) return;

    if (e.detail.source === 'user-interaction') {
     const cameraOrbit = ref.current.getCameraOrbit();

     cameraOrbit.radius =
      otherRef.current.getCameraOrbit().radius;

     otherRef.current.cameraOrbit = cameraOrbit.toString();
    }
   }

   const element = ref.current;
   element.addEventListener('camera-change', handleCameraChange);

   return () =>
    element.removeEventListener('camera-change', handleCameraChange);

  }, [ref.current, otherRef.current]);
 }

 // Cycle through predefined views when user clicks on the axes viewer.
 useEffect(() => {
  let mouseDownSpherePoint: [number, number, number] | undefined;

  function getSpherePoint() {
   const orbit = axesViewerRef.current.getCameraOrbit();
   return spherePoint(orbit.theta, orbit.phi);
  }

  function onMouseDown(e: MouseEvent) {
   if (e.target === axesViewerRef.current) {
    mouseDownSpherePoint = getSpherePoint();
   }
  }

  function onMouseUp(e: MouseEvent) {
   if (e.target === axesViewerRef.current) {
    const euclEps = 0.01;
    const radEps = 0.1;

    const spherePoint = getSpherePoint();

    const clickDist = mouseDownSpherePoint
     ? euclideanDist(spherePoint, mouseDownSpherePoint)
     : Infinity;

    if (clickDist > euclEps) {
     return;
    }

    const axesOrbit = axesViewerRef.current.getCameraOrbit();
    const modelOrbit = modelViewerRef.current.getCameraOrbit();

    const [currentIndex, dist, radDist] =
     getClosestPredefinedOrbitIndex(
      axesOrbit.theta,
      axesOrbit.phi
     );

    const newIndex =
     dist < euclEps && radDist < radEps
      ? (currentIndex + 1) % PREDEFINED_ORBITS.length
      : currentIndex;

    const [name, theta, phi] = PREDEFINED_ORBITS[newIndex];

    Object.assign(modelOrbit, {theta, phi});

    modelViewerRef.current.cameraOrbit =
     axesViewerRef.current.cameraOrbit =
      modelOrbit.toString();

    toastRef.current?.show({
     severity: 'info',
     detail: `${name} view`,
     life: 1000
    });

    setInteractionPrompt('none');
   }
  }

  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);

  return () => {
   window.removeEventListener('mousedown', onMouseDown);
   window.removeEventListener('mouseup', onMouseUp);
  };
 });

 const formatDimension = (value: number) =>
  value.toLocaleString('sv-SE', {
   minimumFractionDigits: 1,
   maximumFractionDigits: 1
  });

 return (
  <div
   className={className}
   style={{
    display: 'flex',
    flexDirection: 'column',
    position: 'relative',
    flex: 1,
    width: '100%',
    backgroundColor,
    ...(style ?? {})
   }}
  >
   <Toast ref={toastRef} position="top-right" />

   <style>
    {`
     @keyframes pulse {
      0% { opacity: 0.4; }
      50% { opacity: 0.7; }
      100% { opacity: 0.4; }
     }
    `}
   </style>

   {!loaded && cachedImageHash &&
    <img
     src={cachedImageHash.uri}
     style={{
      animation: 'pulse 1.5s ease-in-out infinite',
      position: 'absolute',
      pointerEvents: 'none',
      width: '100%',
      height: '100%'
     }}
    />
   }

   <model-viewer
    orientation="0deg -90deg 0deg"
    class="main-viewer"
    src={modelUri}
    style={{
     transition: 'opacity 0.5s',
     opacity: loaded ? 1 : 0,
     position: 'absolute',
     width: '100%',
     height: '100%',
     backgroundColor,
    }}
    camera-orbit={originalOrbit}
    interaction-prompt={interactionPrompt}
    environment-image="./skybox-lights.jpg"
    max-camera-orbit="auto 180deg auto"
    min-camera-orbit="auto 0deg auto"
    camera-controls
    ref={modelViewerRef}
   >
    <span slot="progress-bar"></span>
   </model-viewer>

   {state.view.showAxes && (
    <model-viewer
     orientation="0deg -90deg 0deg"
     src="./axes.glb"
     style={{
      position: 'absolute',
      bottom: 0,
      left: 0,
      zIndex: 10,
      height: '100px',
      width: '100px',
      backgroundColor: 'transparent',
     }}
     loading="eager"
     camera-orbit={originalOrbit}
     environment-image="./skybox-lights.jpg"
     max-camera-orbit="auto 180deg auto"
     min-camera-orbit="auto 0deg auto"
     orbit-sensitivity="5"
     interaction-prompt="none"
     camera-controls="false"
     disable-zoom
     disable-tap
     disable-pan
     ref={axesViewerRef}
    >
     <span slot="progress-bar"></span>
    </model-viewer>
   )}

   {showDimensions && loaded && (
    <div
     aria-live="polite"
     style={{
      position: 'absolute',
      bottom: '12px',
      right: '12px',
      zIndex: 20,
      padding: '10px 14px',
      borderRadius: '7px',
      backgroundColor: 'rgba(25,25,25,0.88)',
      color: '#FFFFFF',
      fontSize: '13px',
      lineHeight: '1.7',
      boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
      pointerEvents: 'none',
      maxWidth: 'calc(100% - 24px)',
      boxSizing: 'border-box'
     }}
    >
     <div
      style={{
       fontWeight: 600,
       marginBottom: '4px'
      }}
     >
      Modellmått
     </div>

     {dimensions ? (
      <>
       <div>X: {formatDimension(dimensions.x)} mm</div>
       <div>Y: {formatDimension(dimensions.y)} mm</div>
       <div>Z: {formatDimension(dimensions.z)} mm</div>
      </>
     ) : (
      <div>Mått ej tillgängliga</div>
     )}
    </div>
   )}
  </div>
 );
}
