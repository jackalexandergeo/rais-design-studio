import * as THREE from "three";
import { Capsule } from "three/examples/jsm/math/Capsule.js";
import type { MeshBVH } from "three-mesh-bvh";
import type { Logger } from "./log";

const GRAVITY = 25;
// top speed ≈ ACCEL / FRICTION → ~3.5 m/s walking; friction 10 stops you in ~0.3s (no ice-rink glide)
const GROUND_ACCEL = 35;
const AIR_ACCEL = 5;
const GROUND_FRICTION = 10;
const AIR_FRICTION = 1;
const JUMP_SPEED = 6;
const EYE_HEIGHT = 1.7;
const BODY_RADIUS = 0.35;
const MAX_COLLISION_STEPS = 5;

export const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export type PlayerStats = {
  pos: [number, number, number];
  vel: [number, number, number];
  isOnFloor: boolean;
  fallResetCount: number;
};

export class Player {
  private body: Capsule;
  private velocity = new THREE.Vector3();
  private forward = new THREE.Vector3();
  private right = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private isOnFloor = false;
  private isActive = false;
  speedMultiplier = 1; // top speed scales linearly (top speed = accel / friction)
  fallResetY = -30; // set per model from its bounding box (IFC keeps real elevations)
  private keys: Record<string, boolean> = {};
  private fallResetCount = 0;
  readonly spawnPos = new THREE.Vector3(0, 5, 0); // where a fall resets to

  private bvh: MeshBVH | null = null;
  private boxBuf = new THREE.Box3();
  private segBuf = new THREE.Line3();
  private triPointBuf = new THREE.Vector3();
  private capsulePointBuf = new THREE.Vector3();
  private deltaBuf = new THREE.Vector3();
  private normalBuf = new THREE.Vector3();

  constructor(
    private camera: THREE.PerspectiveCamera,
    private logger?: Logger
  ) {
    this.body = new Capsule(
      new THREE.Vector3(0, BODY_RADIUS, 0),
      new THREE.Vector3(0, EYE_HEIGHT, 0),
      BODY_RADIUS
    );
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  dispose() {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    this.bvh = null;
  }

  setBVH(bvh: MeshBVH | null) {
    this.bvh = bvh;
  }

  setActive(active: boolean) {
    this.isActive = active;
    if (!active) {
      this.keys = {};
      this.velocity.x = 0;
      this.velocity.z = 0;
    }
  }

  // asSpawn false: move without changing where a fall resets to (a pose in mid-air would reset to itself forever)
  setPosition(pos: THREE.Vector3, asSpawn = true) {
    if (asSpawn) this.spawnPos.copy(pos);
    this.body.start.set(pos.x, pos.y - EYE_HEIGHT + BODY_RADIUS, pos.z);
    this.body.end.set(pos.x, pos.y, pos.z);
    this.velocity.set(0, 0, 0);
    this.camera.position.copy(this.body.end);
    if (asSpawn) this.logger?.({ kind: "spawn", pos: [pos.x, pos.y, pos.z] });
  }

  getStats(): PlayerStats {
    return {
      pos: [this.body.end.x, this.body.end.y, this.body.end.z],
      vel: [this.velocity.x, this.velocity.y, this.velocity.z],
      isOnFloor: this.isOnFloor,
      fallResetCount: this.fallResetCount
    };
  }

  update(dt: number) {
    // Grounded: reset to one frame of gravity — enough to keep floor contact (so isOnFloor keeps
    // firing) without accumulating downward velocity that shoves the capsule around at tile seams.
    if (this.isOnFloor) this.velocity.y = -GRAVITY * dt;
    else this.velocity.y -= GRAVITY * dt;
    const keep = Math.exp(-(this.isOnFloor ? GROUND_FRICTION : AIR_FRICTION) * dt);
    this.velocity.x *= keep;
    this.velocity.z *= keep;

    this.camera.getWorldDirection(this.forward);
    this.forward.y = 0;
    this.forward.normalize();
    this.right.copy(this.forward).cross(this.camera.up);

    if (this.isActive) {
      const accel = (this.isOnFloor ? GROUND_ACCEL : AIR_ACCEL) * this.speedMultiplier * dt;
      if (this.keys.KeyW || this.keys.ArrowUp)
        this.velocity.addScaledVector(this.forward, accel);
      if (this.keys.KeyS || this.keys.ArrowDown)
        this.velocity.addScaledVector(this.forward, -accel);
      if (this.keys.KeyD || this.keys.ArrowRight)
        this.velocity.addScaledVector(this.right, accel);
      if (this.keys.KeyA || this.keys.ArrowLeft)
        this.velocity.addScaledVector(this.right, -accel);
      if (this.keys.Space && this.isOnFloor) {
        this.velocity.y = JUMP_SPEED;
        this.isOnFloor = false;
      }
    }

    // Substep only as much as needed to never move more than a quarter radius per collision check
    // (no tunnelling). At high FPS that's 1 check per frame; near detailed geometry (window frames,
    // door hardware) each check tests hundreds of triangles, so fixed 5 steps cost ~5ms/frame.
    const travel = this.velocity.length() * dt;
    const steps = Math.min(MAX_COLLISION_STEPS, Math.max(1, Math.ceil(travel / (BODY_RADIUS * 0.25))));
    const stepDt = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.tmp.copy(this.velocity).multiplyScalar(stepDt);
      this.body.translate(this.tmp);
      this.resolveCollision(stepDt);
    }

    this.camera.position.copy(this.body.end);

    if (this.body.end.y < this.fallResetY) {
      this.fallResetCount++;
      this.logger?.({ kind: "fall-reset", count: this.fallResetCount, lastY: this.body.end.y });
      this.setPosition(this.spawnPos);
    }
  }

  private resolveCollision(dt: number) {
    const bvh = this.bvh;
    if (!bvh) return;

    const radius = this.body.radius;
    this.segBuf.start.copy(this.body.start);
    this.segBuf.end.copy(this.body.end);

    this.boxBuf.makeEmpty();
    this.boxBuf.expandByPoint(this.segBuf.start);
    this.boxBuf.expandByPoint(this.segBuf.end);
    this.boxBuf.min.addScalar(-radius);
    this.boxBuf.max.addScalar(radius);

    bvh.shapecast({
      intersectsBounds: (box) => box.intersectsBox(this.boxBuf),
      intersectsTriangle: (tri) => {
        const distance = tri.closestPointToSegment(this.segBuf, this.triPointBuf, this.capsulePointBuf);
        if (distance < radius) {
          const depth = radius - distance;
          const direction = this.capsulePointBuf.sub(this.triPointBuf).normalize();
          this.segBuf.start.addScaledVector(direction, depth);
          this.segBuf.end.addScaledVector(direction, depth);
        }
        return false;
      }
    });

    // net adjustment from collision push
    this.deltaBuf.subVectors(this.segBuf.end, this.body.end);
    this.isOnFloor = this.deltaBuf.y > Math.abs(dt * this.velocity.y * 0.25);

    this.body.start.copy(this.segBuf.start);
    this.body.end.copy(this.segBuf.end);

    if (!this.isOnFloor && this.deltaBuf.lengthSq() > 1e-12) {
      this.normalBuf.copy(this.deltaBuf).normalize();
      this.velocity.addScaledVector(this.normalBuf, -this.normalBuf.dot(this.velocity));
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (isTyping(e.target)) return; // w/a/s/d typed into a page field is text, not walking
    this.keys[e.code] = true;
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys[e.code] = false;
  };
}
