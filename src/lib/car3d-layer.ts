import * as THREE from "three";
import mapboxgl from "mapbox-gl";

export type Car3DLayer = mapboxgl.CustomLayerInterface & {
  /** Move the car to a new fix and heading (degrees clockwise from north). */
  update: (lng: number, lat: number, heading: number | null) => void;
  setBrand: (color: string) => void;
};

/**
 * A real 3D car on the Mapbox map.
 *
 * The car is built from simple shapes (body, hood, glass cabin, roof, wheels,
 * mirrors, headlights and tail lights), drawn by Three.js in a Mapbox custom
 * layer. It is scaled up from real car size so it reads at street zoom, like
 * the taxi in the ride-hailing reference, and it turns with the GPS heading.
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
    const material = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.45,
      roughness: 0.34,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.32,
    });
    return material;
  };
  bodyMaterial = makeBody(brand);

  const glass = new THREE.MeshStandardMaterial({
    color: 0x0a1a24,
    metalness: 0.9,
    roughness: 0.12,
    emissive: 0x0b2a38,
    emissiveIntensity: 0.5,
  });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x080d11, roughness: 0.95 });
  const hubMaterial = new THREE.MeshStandardMaterial({ color: 0xbfd4dc, metalness: 0.85, roughness: 0.3 });
  const headlight = new THREE.MeshStandardMaterial({
    color: 0xfff6cf,
    emissive: 0xfff1b0,
    emissiveIntensity: 2.6,
  });
  const taillight = new THREE.MeshStandardMaterial({
    color: 0xff4a3d,
    emissive: 0xff2a1c,
    emissiveIntensity: 2.0,
  });

  const car = new THREE.Group();
  const add = (mesh: THREE.Mesh, x: number, y: number, z: number) => {
    mesh.position.set(x, y, z);
    car.add(mesh);
    return mesh;
  };

  // Body: nose points to -Z (north when heading is 0).
  add(new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.64, 4.6), bodyMaterial), 0, 0.76, 0);
  // Hood, slightly lower than the deck.
  const hood = add(new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.26, 1.35), bodyMaterial), 0, 1.12, -1.52);
  hood.rotation.x = -0.1;
  // Glass cabin and body-coloured roof.
  add(new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.58, 2.35), glass), 0, 1.34, 0.3);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 1.8), bodyMaterial), 0, 1.66, 0.32);
  // Pillars so the cabin reads as a car, not a block of glass.
  for (const x of [-0.79, 0.79]) {
    for (const z of [-0.62, 1.22]) {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.58, 0.12), bodyMaterial), x, 1.34, z);
    }
  }

  const wheelGeometry = new THREE.CylinderGeometry(0.4, 0.4, 0.32, 22);
  const rimGeometry = new THREE.CylinderGeometry(0.2, 0.2, 0.34, 18);
  for (const x of [-0.98, 0.98]) {
    for (const z of [-1.42, 1.44]) {
      const wheel = add(new THREE.Mesh(wheelGeometry, tyre), x, 0.4, z);
      wheel.rotation.z = Math.PI / 2;
      const hub = add(new THREE.Mesh(rimGeometry, hubMaterial), x, 0.4, z);
      hub.rotation.z = Math.PI / 2;
    }
  }

  for (const x of [-0.6, 0.6]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.17, 0.09), headlight), x, 0.88, -2.3);
  }
  for (const x of [-0.62, 0.62]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.15, 0.09), taillight), x, 0.92, 2.3);
  }
  for (const x of [-1.07, 1.07]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.13, 0.18), bodyMaterial), x, 1.3, -0.74);
  }
  // Bumpers
  add(new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.22, 0.16), tyre), 0, 0.55, -2.36);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.22, 0.16), tyre), 0, 0.55, 2.36);

  // Soft shadow under the car.
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1, 32),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false })
  );
  shadow.scale.set(2.3, 3.4, 1);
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
