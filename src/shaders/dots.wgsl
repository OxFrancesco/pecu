// The trail behind the mascot, and the picture it takes along: one square for each dot. The same sums as dotAt in src/walk.ts.
import { chance } from "./dither.wgsl"

struct Scene {
  colour: vec4f,
  extent: vec2f,  // width and height in cells
  line: f32,
  size: f32,      // the mascot's, in cells
  start: f32,      // where the trail starts
  round: f32,     // cells the ground passes in one loop
  place: f32,     // from 0 to 1 through the loop
  lit: f32,
  since: f32,     // seconds since the dots left
  hop: f32,
  scale: f32,     // pixels for one cell
  bare: f32,      // cells around each dot of a picture, when this draws the bare ground under it
  clears: f32,
  spare: f32,
}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var<storage, read> dots: array<vec4f>;

const TRAILS = 9.0;
const TRAVEL = 0.3;
const SPREAD = 0.12;
const BEND = 12.0;
const PI = 3.14159265;

fn round_up(v: f32) -> f32 { return floor(v + 0.5); }
fn trail_at(n: i32) -> vec3f {
  let long = scene.round / TRAILS;
  let start = floor(chance(n) * long) + scene.place * scene.round;
  let past = start - floor(start / long) * long;
  let far = past / long;
  let x = scene.start - past;
  let y = round_up(scene.line - 2.0 - pow(chance(n + 4000), 1.6) * scene.size * 0.3) - far * chance(n + 6000) * scene.size * 0.12;
  let there = select(0.0, 1.0, chance(n + 9000) <= smoothstep(0.0, 26.0, x));
  return vec3f(x, y, clamp(far * 30.0, 0.0, 1.0) * clamp((chance(n + 7000) - far) * 10.0, 0.0, 1.0) * there);
}
fn spot(at: vec2f) -> vec3f {
  if (at.x < 0.0) { return trail_at(i32(at.y)); }
  return vec3f(at.x, at.y - scene.hop, 1.0);
}
fn dot_at(n: i32) -> vec3f {
  let ends = dots[n];
  if (scene.since >= TRAVEL + SPREAD) { return spot(ends.zw); }
  let home = select(ends.xy, ends.zw, ends.x < 0.0);
  let drift = sin(home.x * 0.045 + home.y * 0.03) * 0.5 + 0.5;
  let t = clamp((scene.since - (drift * 0.7 + chance(n) * 0.3) * SPREAD) / TRAVEL, 0.0, 1.0);
  let gone = select(1.0 - pow(2.0 - 2.0 * t, 3.0) / 2.0, 4.0 * t * t * t, t < 0.5);
  let turn = sin(home.x * 0.021 - home.y * 0.034 + 1.0) * 3.1 + chance(n + 5) * 0.9;
  let bend = sin(PI * gone) * BEND * (0.45 + chance(n + 9) * 0.75);
  return mix(spot(ends.xy), spot(ends.zw), gone) + vec3f(cos(turn) * bend, sin(turn) * bend, 0.0);
}

struct Out {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) box: vec4f,
}
@vertex fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) n: u32) -> Out {
  let here = dot_at(i32(n));
  let arriving = select(0.0, 1.0, chance(i32(n) * 2) < scene.lit);
  let half_size = select(0.5 * here.z * arriving, 0.5 + scene.bare, scene.clears > 0.5);
  let middle = here.xy + vec2f(0.5 - (1.0 - scene.lit) * 30.0, 0.5);
  let low = (middle - half_size) * scene.scale;
  let high = (middle + half_size) * scene.scale;
  let pick = vec2f(f32((v == 1u) || (v == 2u) || (v == 4u)), f32((v == 2u) || (v == 4u) || (v == 5u)));
  let at = mix(low - 1.0, high + 1.0, pick) / (scene.extent * scene.scale);
  var out: Out;
  out.position = vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
  if (half_size <= 0.0) { out.position = vec4f(2.0, 2.0, 0.0, 1.0); }
  out.box = vec4f(low, high);
  return out;
}
@fragment fn fs_main(in: Out) -> @location(0) vec4f {
  let covered = clamp(min(in.position.xy + 0.5, in.box.zw) - max(in.position.xy - 0.5, in.box.xy), vec2f(0.0), vec2f(1.0));
  return vec4f(scene.colour.rgb, 1.0) * (covered.x * covered.y);
}
