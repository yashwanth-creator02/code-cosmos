import * as THREE from 'three';

/** Options for creating a camera-facing ring around a planet. */
export interface RingOptions {
  inner: number;
  outer: number;
  color: number;
  opacity: number;
  segments: number;
}

/** Minimal planet shape needed to position rings. */
export interface RingAnchor {
  position: THREE.Vector3;
}

/**
 * Manages camera-facing rings around planets (uncommitted, compressed, selection).
 * Keeps geometry/material lifecycle (creation and disposal) in one place.
 */
export class RingManager {
  constructor(private readonly scene: THREE.Scene) {}

  /**
   * Adds a ring for a file if that file does not already have one in the map.
   */
  add(
    map: Map<string, THREE.Mesh>,
    fileId: string,
    options: RingOptions,
    position: THREE.Vector3
  ): void {
    if (map.has(fileId)) {
      return;
    }
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(options.inner, options.outer, options.segments),
      new THREE.MeshBasicMaterial({
        color: options.color,
        transparent: true,
        opacity: options.opacity,
        side: THREE.DoubleSide,
      })
    );
    ring.position.copy(position);
    map.set(fileId, ring);
    this.scene.add(ring);
  }

  /**
   * Per-frame update: follow the planet, face the camera, and set opacity.
   */
  update(
    map: Map<string, THREE.Mesh>,
    planets: Map<string, RingAnchor>,
    camera: THREE.Camera,
    opacity: number
  ): void {
    map.forEach((ring, fileId) => {
      const planet = planets.get(fileId);
      if (planet) {
        ring.position.copy(planet.position);
      }
      ring.quaternion.copy(camera.quaternion);
      (ring.material as THREE.MeshBasicMaterial).opacity = opacity;
    });
  }

  /**
   * Removes and disposes every ring in a map.
   */
  disposeAll(map: Map<string, THREE.Mesh>): void {
    map.forEach((ring) => {
      this.scene.remove(ring);
      (ring.material as THREE.MeshBasicMaterial).dispose();
      ring.geometry.dispose();
    });
    map.clear();
  }
}
