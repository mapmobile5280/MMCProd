import * as THREE from "three";
import mapboxgl from "mapbox-gl";

export type Car3DLayer = mapboxgl.CustomLayerInterface & {
  /** Move the car to a new fix and heading (degrees clockwise from north). */
  update: (lng: number, lat: number, heading: number | null) => void;
  setBrand: (color: string) => void;
};

/**
 * A contemporary car on the Mapbox map.
 *
 * The body is a smooth, low fastback silhouette extruded across the width, with
 * a raked glass canopy, a full-width light bar at each end and aero-style
 * wheels. It is drawn by Three.js in a Mapbox custom layer and turns with the
 * GPS heading. The shape is scaled up from real car size so it reads at street
 * zoom, like the car in a ride-hailing app.
 */
export function createCar3DLayer(
  initial: { lng: number; lat: number; heading: number },
  brand: string
): Car3DLayer {
  const state = { ...initial };
  let map: mapboxgl.Map | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  const camera = new THREE.Camera();
  const scene = new THREE.Scene();

  let bodyMaterial: THREE.MeshStandardMaterial | null = null;
  const makeBody = (color: string) => {
    // MeshStandardMaterial matches the rest of the map layers: it keeps the
    // bright brand paint under the custom layer's lighting.
    return new THREE.MeshStandardMaterial({
      color,
      metalness: 0.45,
      roughness: 0.3,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.5,
      side: THREE.DoubleSide,
    });
  };
  bodyMaterial = makeBody(brand);

  const glass = new THREE.MeshStandardMaterial({
    color: 0x06141c,
    metalness: 0.6,
    roughness: 0.12,
    emissive: 0x0b2a38,
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide,
  });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x070b0e, roughness: 0.92 });
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: 0xcfe6ee,
    metalness: 0.9,
    roughness: 0.25,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x0a1014, roughness: 0.6 });
  const headlight = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff4d0,
    emissiveIntensity: 3,
  });
  const taillight = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff1a10,
    emissiveIntensity: 2.5,
  });

  const car = new THREE.Group();
  const add = (mesh: THREE.Mesh, x: number, y: number, z: number) => {
    mesh.position.set(x, y, z);
    car.add(mesh);
    return mesh;
  };

  // Body: a low fastback profile, nose pointing to -Z (north when heading 0).
  // The shape is drawn in (length, height) and extruded across the width.
  // Counter-clockwise so the extruded faces point outward.
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.25, 0.26);
  bodyShape.lineTo(2.2, 0.26);
  bodyShape.lineTo(2.3, 0.44);
  bodyShape.quadraticCurveTo(2.3, 0.64, 2.15, 0.72);
  bodyShape.quadraticCurveTo(1.85, 0.86, 1.1, 0.9);
  bodyShape.lineTo(-1.15, 0.9);
  bodyShape.lineTo(-2.05, 0.84);
  bodyShape.quadraticCurveTo(-2.3, 0.8, -2.32, 0.58);
  bodyShape.closePath();
  const bodyGeometry = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.86,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.08,
    bevelThickness: 0.08,
    curveSegments: 14,
  });
  bodyGeometry.translate(0, 0, -0.93);
  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
  body.rotation.y = Math.PI / 2;
  car.add(body);

  // Raked glass canopy. A panoramic roof keeps the silhouette modern.
  const cabinShape = new THREE.Shape();
  cabinShape.moveTo(1.02, 0.88);
  cabinShape.quadraticCurveTo(0.78, 1.32, 0.3, 1.38);
  cabinShape.lineTo(-0.5, 1.36);
  cabinShape.quadraticCurveTo(-1.0, 1.3, -1.2, 0.88);
  cabinShape.closePath();
  const cabinGeometry = new THREE.ExtrudeGeometry(cabinShape, {
    depth: 1.58,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.05,
    bevelThickness: 0.05,
    curveSegments: 14,
  });
  cabinGeometry.translate(0, 0, -0.79);
  const cabin = new THREE.Mesh(cabinGeometry, glass);
  cabin.rotation.y = Math.PI / 2;
  car.add(cabin);

  // A narrow body-colour spine on the roof, so the glass reads as windows.
  add(new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.05, 1.05), bodyMaterial), 0, 1.39, 0.02);

  // Aero wheels with bright rims.
  const wheelGeometry = new THREE.CylinderGeometry(0.38, 0.38, 0.26, 28);
  const rimGeometry = new THREE.CylinderGeometry(0.22, 0.22, 0.28, 24);
  for (const x of [-0.94, 0.94]) {
    for (const z of [-1.45, 1.45]) {
      const wheel = add(new THREE.Mesh(wheelGeometry, tyre), x, 0.38, z);
      wheel.rotation.z = Math.PI / 2;
      const rim = add(new THREE.Mesh(rimGeometry, rimMaterial), x, 0.38, z);
      rim.rotation.z = Math.PI / 2;
    }
  }

  // Full-width light bars, the signature of a current EV.
  add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 0.05), headlight), 0, 0.68, -2.31);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 0.05), taillight), 0, 0.72, 2.31);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.14, 0.04), trim), 0, 0.46, -2.32);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.04), trim), 0, 0.36, 2.32);

  // Side mirrors, door handles and a low side crease.
  for (const x of [-1.0, 1.0]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.22), bodyMaterial), x, 1.0, -0.55);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.18), trim), x * 0.94, 0.82, 0.18);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.04, 3.1), trim), x * 0.94, 0.6, 0);
  }

  // Soft shadow under the car.
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1, 32),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false })
  );
  shadow.scale.set(2.2, 3.2, 1);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.03, 0);
  car.add(shadow);

  scene.add(car);

  scene.add(new THREE.AmbientLight(0xffffff, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 2.8);
  key.position.set(-3, 5, 2);
  scene.add(key);
  const rimLight = new THREE.DirectionalLight(0x8fe8ff, 1.5);
  rimLight.position.set(3, -2, 3);
  scene.add(rimLight);

  const layer: Car3DLayer = {
    id: "mmc-car-3d",
    type: "custom",
    // Standard style needs a slot, or custom layers render under the basemap.
    slot: "top",
    renderingMode: "3d",
    onAdd(mapInstance, gl) {
      map = mapInstance;
      renderer = new THREE.WebGLRenderer({
        canvas: mapInstance.getCanvas(),
        context: gl,
        antialias: true,
        alpha: true,
      });
      renderer.autoClear = false;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    },
    onRemove() {
      renderer?.dispose();
      renderer = null;
      map = null;
    },
    render(_gl, matrix) {
      if (!map || !renderer) return;
      // Keep the car about the same size on screen at any zoom: bigger in
      // metres when zoomed out, smaller when zoomed in.
      const zoom = map.getZoom();
      const metersPerPixel =
        (40075017 * Math.cos((state.lat * Math.PI) / 180)) / (512 * Math.pow(2, zoom));
      car.scale.setScalar((92 * metersPerPixel) / 4.6);

      const mercator = mapboxgl.MercatorCoordinate.fromLngLat([state.lng, state.lat], 0);
      const scale = mercator.meterInMercatorCoordinateUnits();
      const projection = new THREE.Matrix4().fromArray(matrix as unknown as number[]);
      const spin = new THREE.Matrix4().makeRotationZ((state.heading * Math.PI) / 180);
      const orient = new THREE.Matrix4().makeRotationX(Math.PI / 2);
      const model = new THREE.Matrix4()
        .makeTranslation(mercator.x, mercator.y, mercator.z)
        .multiply(spin)
        .multiply(new THREE.Matrix4().makeScale(scale, -scale, scale))
        .multiply(orient);
      camera.projectionMatrix = projection.multiply(model);
      camera.projectionMatrixInverse = camera.projectionMatrix.clone().invert();
      renderer.resetState();
      renderer.render(scene, camera);
    },
    update(lng, lat, heading) {
      state.lng = lng;
      state.lat = lat;
      if (heading !== null && Number.isFinite(Number(heading))) state.heading = Number(heading);
      map?.triggerRepaint();
    },
    setBrand(color) {
      if (!bodyMaterial) return;
      bodyMaterial.color.set(color);
      bodyMaterial.emissive.set(color);
    },
  };

  return layer;
}
