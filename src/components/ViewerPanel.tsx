// Portions of this file are Copyright 2021 Google LLC, and licensed under GPL2+. See COPYING.

import {
 CSSProperties,
 useCallback,
 useContext,
 useEffect,
 useRef,
 useState
} from 'react';

import { ModelContext } from './contexts.ts';
import { Toast } from 'primereact/toast';

import {
 blurHashToImage,
 imageToBlurhash,
 imageToThumbhash,
 thumbHashToImage
} from '../io/image_hashes.ts';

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

const BACKGROUND_STORAGE_KEY =
 'openscad-playground-viewer-background';

const BACKGROUND_EVENT =
 'openscad-playground-background-change';

const DIMENSIONS_STORAGE_KEY =
 'openscad-playground-show-dimensions';

const DIMENSIONS_EVENT =
 'openscad-playground-dimensions-change';

const MEASURE_EVENT =
 'openscad-playground-measure-change';

const MEASURE_RESET_EVENT =
 'openscad-playground-measure-reset';

const MEASURE_LINE_COLOR = '#FF3333';
const MEASURE_LINE_WIDTH = 2;

type Vector3 = {
 x: number;
 y: number;
 z: number;
};

type MeasurementPoint = {
 position: Vector3;
 normal: Vector3;
};

type ScreenPoint = {
 x: number;
 y: number;
};

function getSavedBackground(): string {
 try {
  const saved = localStorage.getItem(BACKGROUND_STORAGE_KEY);

  if (
   saved &&
   BACKGROUND_COLORS.some(color => color.value === saved)
  ) {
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

function spherePoint(
 theta: number,
 phi: number
): [number, number, number] {
 return [
  Math.cos(theta) * Math.sin(phi),
  Math.sin(theta) * Math.sin(phi),
  Math.cos(phi),
 ];
}

function euclideanDist(
 a: [number, number, number],
 b: [number, number, number]
): number {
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

 const points = PREDEFINED_ORBITS.map(
  ([_, t, p]) => spherePoint(t, p)
 );

 const distances = points.map(
  p => euclideanDist(point, p)
 );

 const radDistances = PREDEFINED_ORBITS.map(
  ([_, ptheta, pphi]) =>
   Math.max(
    radDist(theta, ptheta),
    radDist(phi, pphi)
   )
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

function validVector(value: any): value is Vector3 {
 return value &&
  Number.isFinite(value.x) &&
  Number.isFinite(value.y) &&
  Number.isFinite(value.z);
}

function distanceBetween(
 a: Vector3,
 b: Vector3
): number {
 return Math.hypot(
  b.x - a.x,
  b.y - a.y,
  b.z - a.z
 );
}

function formatDimension(value: number): string {
 return value.toLocaleString('sv-SE', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1
 });
}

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

 const [interactionPrompt, setInteractionPrompt] =
  useState('auto');

 const modelViewerRef = useRef<any>();
 const axesViewerRef = useRef<any>();

 const containerRef = useRef<HTMLDivElement>(null);

 const hotspotARef = useRef<HTMLDivElement>(null);
 const hotspotBRef = useRef<HTMLDivElement>(null);

 const lineRef = useRef<SVGLineElement>(null);
 const measurementLabelRef = useRef<HTMLDivElement>(null);

 const toastRef = useRef<Toast>(null);

 const [loadedUri, setLoadedUri] =
  useState<string | undefined>();

 const [cachedImageHash, setCachedImageHash] = useState<
  {hash: string, uri: string} | undefined
 >(undefined);

 const [backgroundColor, setBackgroundColor] =
  useState(getSavedBackground);

 const [showDimensions, setShowDimensions] =
  useState(getSavedDimensions);

 const [dimensions, setDimensions] =
  useState<Vector3 | null>(null);

 const [measureEnabled, setMeasureEnabled] =
  useState(false);

 const [measurementPoints, setMeasurementPoints] =
  useState<MeasurementPoint[]>([]);

 // Unique ID for each measurement.
 // Prevents old hotspot elements from being reused.
 const [measurementId, setMeasurementId] =
  useState(0);

 const pointerStart = useRef<{
  x: number;
  y: number;
  id: number;
  time: number;
 } | null>(null);

 const modelUri =
  state.output?.displayFileURL ??
  state.output?.outFileURL ??
  '';

 const loaded = loadedUri === modelUri;

 // Background color updates
 useEffect(() => {
  const handleBackgroundChange = (event: Event) => {
   const customEvent =
    event as CustomEvent<{color: string}>;

   const color = customEvent.detail?.color;

   if (
    BACKGROUND_COLORS.some(
     item => item.value === color
    )
   ) {
    setBackgroundColor(color);
   }
  };

  window.addEventListener(
   BACKGROUND_EVENT,
   handleBackgroundChange
  );

  return () => {
   window.removeEventListener(
    BACKGROUND_EVENT,
    handleBackgroundChange
   );
  };
 }, []);

 // Dimensions visibility
 useEffect(() => {
  const handleDimensionsChange = (event: Event) => {
   const customEvent =
    event as CustomEvent<{visible: boolean}>;

   if (
    typeof customEvent.detail?.visible === 'boolean'
   ) {
    setShowDimensions(customEvent.detail.visible);
   }
  };

  window.addEventListener(
   DIMENSIONS_EVENT,
   handleDimensionsChange
  );

  return () => {
   window.removeEventListener(
    DIMENSIONS_EVENT,
    handleDimensionsChange
   );
  };
 }, []);

 // Measurement controls
 useEffect(() => {
  const handleMeasureChange = (event: Event) => {
   const customEvent =
    event as CustomEvent<{enabled: boolean}>;

   if (
    typeof customEvent.detail?.enabled === 'boolean'
   ) {
    setMeasureEnabled(customEvent.detail.enabled);
    setMeasurementPoints([]);
    setMeasurementId(id => id + 1);
   }
  };

  const handleMeasureReset = () => {
   setMeasurementPoints([]);
   setMeasurementId(id => id + 1);
  };

  window.addEventListener(
   MEASURE_EVENT,
   handleMeasureChange
  );

  window.addEventListener(
   MEASURE_RESET_EVENT,
   handleMeasureReset
  );

  return () => {
   window.removeEventListener(
    MEASURE_EVENT,
    handleMeasureChange
   );

   window.removeEventListener(
    MEASURE_RESET_EVENT,
    handleMeasureReset
   );
  };
 }, []);

 // Update line and label positions
 const updateMeasurementLine = useCallback(() => {
  const line = lineRef.current;
  const container = containerRef.current;

  const hotspotA = hotspotARef.current;
  const hotspotB = hotspotBRef.current;

  if (
   !line ||
   !container ||
   !hotspotA ||
   !hotspotB
  ) {
   return;
  }

  const containerRect =
   container.getBoundingClientRect();

  const rectA =
   hotspotA.getBoundingClientRect();

  const rectB =
   hotspotB.getBoundingClientRect();

  const pointA: ScreenPoint = {
   x: rectA.left + rectA.width / 2 - containerRect.left,
   y: rectA.top + rectA.height / 2 - containerRect.top
  };

  const pointB: ScreenPoint = {
   x: rectB.left + rectB.width / 2 - containerRect.left,
   y: rectB.top + rectB.height / 2 - containerRect.top
  };

  if (
   !Number.isFinite(pointA.x) ||
   !Number.isFinite(pointA.y) ||
   !Number.isFinite(pointB.x) ||
   !Number.isFinite(pointB.y)
  ) {
   return;
  }

  line.setAttribute('x1', String(pointA.x));
  line.setAttribute('y1', String(pointA.y));

  line.setAttribute('x2', String(pointB.x));
  line.setAttribute('y2', String(pointB.y));

  const label = measurementLabelRef.current;

  if (label) {
   const midX = (pointA.x + pointB.x) / 2;
   const midY = (pointA.y + pointB.y) / 2;

   label.style.left = `${midX}px`;
   label.style.top = `${midY}px`;
  }

 }, []);

 // Keep line and label synchronized with camera movement
 useEffect(() => {
  if (
   !measureEnabled ||
   measurementPoints.length !== 2
  ) {
   return;
  }

  const viewer = modelViewerRef.current;
  const container = containerRef.current;

  if (!viewer || !container) return;

  let animationFrame = 0;

  const scheduleLineUpdate = () => {
   cancelAnimationFrame(animationFrame);

   animationFrame = requestAnimationFrame(() => {
    updateMeasurementLine();
   });
  };

  const resizeObserver =
   new ResizeObserver(scheduleLineUpdate);

  resizeObserver.observe(container);

  viewer.addEventListener(
   'camera-change',
   scheduleLineUpdate
  );

  window.addEventListener(
   'resize',
   scheduleLineUpdate
  );

  scheduleLineUpdate();

  return () => {
   cancelAnimationFrame(animationFrame);

   resizeObserver.disconnect();

   viewer.removeEventListener(
    'camera-change',
    scheduleLineUpdate
   );

   window.removeEventListener(
    'resize',
    scheduleLineUpdate
   );
  };

 }, [
  measureEnabled,
  measurementPoints,
  measurementId,
  updateMeasurementLine
 ]);

 // Read model dimensions
 const updateDimensions = useCallback(() => {
  const viewer = modelViewerRef.current;

  if (
   !viewer ||
   !viewer.loaded ||
   !viewer.getDimensions
  ) {
   setDimensions(null);
   return;
  }

  try {
   const result = viewer.getDimensions();

   if (!validVector(result)) {
    setDimensions(null);
    return;
   }

   // Correct Y/Z axis order for OpenSCAD
   setDimensions({
    x: result.x,
    y: result.z,
    z: result.y
   });

  } catch (error) {
   console.warn(
    'Could not calculate model dimensions:',
    error
   );

   setDimensions(null);
  }
 }, []);

 useEffect(() => {
  setDimensions(null);
  setMeasurementPoints([]);
  setMeasurementId(id => id + 1);
 }, [modelUri]);

 useEffect(() => {
  if (showDimensions && loaded) {
   updateDimensions();
  }
 }, [
  showDimensions,
  loaded,
  updateDimensions
 ]);

 // Cached model preview
 if (state?.preview) {
  let {hash, uri} = cachedImageHash ?? {};

  if (
   state.preview.blurhash &&
   hash !== state.preview.blurhash
  ) {
   hash = state.preview.blurhash;
   uri = blurHashToImage(hash, 100, 100);

   setCachedImageHash({hash, uri});

  } else if (
   state.preview.thumbhash &&
   hash !== state.preview.thumbhash
  ) {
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

  const uri =
   await modelViewerRef.current.toDataURL(
    'image/png',
    0.5
   );

  const preview = {
   blurhash: await imageToBlurhash(uri)
  };

  console.log(preview);

  model?.mutate(s => s.preview = preview);

 }, [
  model,
  modelUri,
  setLoadedUri,
  updateDimensions,
  modelViewerRef.current
 ]);

 useEffect(() => {
  if (!modelViewerRef.current) return;

  const element = modelViewerRef.current;

  element.addEventListener('load', onLoad);

  return () =>
   element.removeEventListener('load', onLoad);

 }, [modelViewerRef.current, onLoad]);

 // Synchronize model and axes camera
 for (const ref of [
  modelViewerRef,
  axesViewerRef
 ]) {
  const otherRef =
   ref === modelViewerRef
    ? axesViewerRef
    : modelViewerRef;

  useEffect(() => {
   if (!ref.current) return;

   function handleCameraChange(e: any) {
    if (!otherRef.current) return;

    if (
     e.detail.source === 'user-interaction'
    ) {
     const cameraOrbit =
      ref.current.getCameraOrbit();

     cameraOrbit.radius =
      otherRef.current.getCameraOrbit().radius;

     otherRef.current.cameraOrbit =
      cameraOrbit.toString();
    }
   }

   const element = ref.current;

   element.addEventListener(
    'camera-change',
    handleCameraChange
   );

   return () =>
    element.removeEventListener(
     'camera-change',
     handleCameraChange
    );

  }, [
   ref.current,
   otherRef.current
  ]);
 }

 // Predefined camera views
 useEffect(() => {
  let mouseDownSpherePoint:
   [number, number, number] | undefined;

  function getSpherePoint() {
   const orbit =
    axesViewerRef.current.getCameraOrbit();

   return spherePoint(
    orbit.theta,
    orbit.phi
   );
  }

  function onMouseDown(e: MouseEvent) {
   if (
    e.target === axesViewerRef.current
   ) {
    mouseDownSpherePoint =
     getSpherePoint();
   }
  }

  function onMouseUp(e: MouseEvent) {
   if (
    e.target === axesViewerRef.current
   ) {
    const euclEps = 0.01;
    const radEps = 0.1;

    const spherePoint = getSpherePoint();

    const clickDist =
     mouseDownSpherePoint
      ? euclideanDist(
       spherePoint,
       mouseDownSpherePoint
      )
      : Infinity;

    if (clickDist > euclEps) return;

    const axesOrbit =
     axesViewerRef.current.getCameraOrbit();

    const modelOrbit =
     modelViewerRef.current.getCameraOrbit();

    const [
     currentIndex,
     dist,
     radDist
    ] = getClosestPredefinedOrbitIndex(
     axesOrbit.theta,
     axesOrbit.phi
    );

    const newIndex =
     dist < euclEps &&
     radDist < radEps
      ? (currentIndex + 1) %
       PREDEFINED_ORBITS.length
      : currentIndex;

    const [
     name,
     theta,
     phi
    ] = PREDEFINED_ORBITS[newIndex];

    Object.assign(
     modelOrbit,
     {theta, phi}
    );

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

  window.addEventListener(
   'mousedown',
   onMouseDown
  );

  window.addEventListener(
   'mouseup',
   onMouseUp
  );

  return () => {
   window.removeEventListener(
    'mousedown',
    onMouseDown
   );

   window.removeEventListener(
    'mouseup',
    onMouseUp
   );
  };
 });

 // Measurement pointer handling
 const handlePointerDown = (event: any) => {
  if (!measureEnabled || !loaded) return;

  const e =
   event.nativeEvent as PointerEvent;

  if (
   !e.isPrimary ||
   (
    e.pointerType === 'mouse' &&
    e.button !== 0
   )
  ) {
   pointerStart.current = null;
   return;
  }

  pointerStart.current = {
   x: e.clientX,
   y: e.clientY,
   id: e.pointerId,
   time: Date.now()
  };
 };

 const handlePointerUp = (event: any) => {
  if (!measureEnabled || !loaded) return;

  const e =
   event.nativeEvent as PointerEvent;

  const start = pointerStart.current;

  pointerStart.current = null;

  if (
   !start ||
   start.id !== e.pointerId ||
   !e.isPrimary
  ) {
   return;
  }

  const movement = Math.hypot(
   e.clientX - start.x,
   e.clientY - start.y
  );

  if (
   movement > 8 ||
   Date.now() - start.time > 700
  ) {
   return;
  }

  const viewer = modelViewerRef.current;

  if (
   !viewer ||
   typeof viewer.positionAndNormalFromPoint !== 'function'
  ) {
   toastRef.current?.show({
    severity: 'warn',
    detail:
     'Punktmätning stöds inte av denna 3D-visare.',
    life: 3000
   });

   return;
  }

  try {
   const hit =
    viewer.positionAndNormalFromPoint(
     e.clientX,
     e.clientY
    );

   if (
    !hit ||
    !validVector(hit.position)
   ) {
    return;
   }

   const point: MeasurementPoint = {
    position: {
     x: hit.position.x,
     y: hit.position.y,
     z: hit.position.z
    },

    normal: validVector(hit.normal)
     ? {
      x: hit.normal.x,
      y: hit.normal.y,
      z: hit.normal.z
     }
     : {
      x: 0,
      y: 1,
      z: 0
     }
   };

   setMeasurementPoints(previous => {
    if (previous.length >= 2) {
     // Third click starts a completely new measurement.
     setMeasurementId(id => id + 1);
     return [point];
    }

    return [...previous, point];
   });

  } catch (error) {
   console.warn(
    'Could not measure point:',
    error
   );
  }
 };

 const pointA = measurementPoints[0];
 const pointB = measurementPoints[1];

 const measurement =
  pointA && pointB
   ? {
    distance: distanceBetween(
     pointA.position,
     pointB.position
    )
   }
   : null;

 return (
  <div
   ref={containerRef}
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
   <Toast
    ref={toastRef}
    position="top-right"
   />

   <style>
    {`
     @keyframes pulse {
      0% { opacity: 0.4; }
      50% { opacity: 0.7; }
      100% { opacity: 0.4; }
     }

     .measurement-hotspot {
      display: block;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      border: 2px solid white;
      background: #ff5722;
      box-shadow: 0 0 0 2px rgba(0,0,0,0.45);
      pointer-events: none;
      --min-hotspot-opacity: 1;
     }
    `}
   </style>

   {!loaded && cachedImageHash && (
    <img
     src={cachedImageHash.uri}
     style={{
      animation:
       'pulse 1.5s ease-in-out infinite',
      position: 'absolute',
      pointerEvents: 'none',
      width: '100%',
      height: '100%'
     }}
    />
   )}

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
     cursor: measureEnabled
      ? 'crosshair'
      : 'grab'
    }}
    camera-orbit={originalOrbit}
    interaction-prompt={interactionPrompt}
    environment-image="./skybox-lights.jpg"
    max-camera-orbit="auto 180deg auto"
    min-camera-orbit="auto 0deg auto"
    camera-controls
    ref={modelViewerRef}
    onPointerDown={handlePointerDown}
    onPointerUp={handlePointerUp}
    onPointerCancel={() => {
     pointerStart.current = null;
    }}
   >
    <span slot="progress-bar"></span>

    {measureEnabled &&
     measurementPoints.map(
      (point, index) => (
       <div
        key={`${measurementId}-${index}`}
        ref={
         index === 0
          ? hotspotARef
          : hotspotBRef
        }
        slot={`hotspot-measure-${index}`}
        className="measurement-hotspot"
        data-position={
         `${point.position.x}m ` +
         `${point.position.y}m ` +
         `${point.position.z}m`
        }
        data-normal={
         `${point.normal.x} ` +
         `${point.normal.y} ` +
         `${point.normal.z}`
        }
        aria-label={
         `Mätpunkt ${index + 1}`
        }
       />
      )
     )}
   </model-viewer>

   {/* Red measurement line and distance label */}
   {measureEnabled &&
    measurementPoints.length === 2 &&
    measurement && (
     <>
      <svg
       aria-hidden="true"
       style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        zIndex: 15,
        pointerEvents: 'none',
        overflow: 'hidden'
       }}
      >
       <line
        ref={lineRef}
        x1="0"
        y1="0"
        x2="0"
        y2="0"
        stroke={MEASURE_LINE_COLOR}
        strokeWidth={MEASURE_LINE_WIDTH}
        strokeLinecap="round"
       />
      </svg>

      <div
       ref={measurementLabelRef}
       style={{
        position: 'absolute',
        left: 0,
        top: 0,
        transform: 'translate(-50%, -50%)',
        zIndex: 16,
        padding: '4px 8px',
        borderRadius: '5px',
        backgroundColor: 'rgba(25,25,25,0.9)',
        color: '#FFFFFF',
        fontSize: '13px',
        fontWeight: 600,
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        boxShadow: '0 1px 5px rgba(0,0,0,0.3)'
       }}
      >
       {formatDimension(measurement.distance)} mm
      </div>
     </>
    )}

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

   {measureEnabled && (
    <div
     aria-live="polite"
     style={{
      position: 'absolute',
      top: '12px',
      right: '12px',
      zIndex: 20,
      padding: '10px 14px',
      borderRadius: '7px',
      backgroundColor:
       'rgba(25,25,25,0.90)',
      color: '#fff',
      fontSize: '13px',
      lineHeight: '1.7',
      maxWidth:
       'calc(100% - 24px)',
      boxSizing: 'border-box'
     }}
    >
     <div
      style={{
       fontWeight: 600
      }}
     >
      Mätverktyg
     </div>

     {!pointA && (
      <div>
       Välj första punkten
      </div>
     )}

     {pointA && !pointB && (
      <div>
       Välj andra punkten
      </div>
     )}

     <button
      type="button"
      onClick={() => {
       setMeasurementPoints([]);
       setMeasurementId(id => id + 1);
      }}
      style={{
       marginTop: '8px',
       padding: '6px 10px',
       cursor: 'pointer',
       borderRadius: '5px',
       border: '1px solid #aaa',
       backgroundColor: '#fff',
       color: '#222'
      }}
     >
      Nollställ mätning
     </button>
    </div>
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
      backgroundColor:
       'rgba(25,25,25,0.88)',
      color: '#FFFFFF',
      fontSize: '13px',
      lineHeight: '1.7',
      boxShadow:
       '0 2px 8px rgba(0,0,0,0.25)',
      pointerEvents: 'none',
      maxWidth:
       'calc(100% - 24px)',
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
       <div>
        X: {
         formatDimension(dimensions.x)
        } mm
       </div>

       <div>
        Y: {
         formatDimension(dimensions.y)
        } mm
       </div>

       <div>
        Z: {
         formatDimension(dimensions.z)
        } mm
       </div>
      </>
     ) : (
      <div>
       Mått ej tillgängliga
      </div>
     )}
    </div>
   )}
  </div>
 );
}
