// The light behind the mascot and the ground that goes by. The same sums as glowAt, opened and ground in src/walk.ts.
import { chance, threshold } from "./dither.wgsl"

struct Scene {
  ink: vec4f,
  paper: vec4f,
  extent: vec2f,  // width and height in cells
  middle: vec2f,  // where the light opens from
  reach: vec2f,   // how far it goes to the sides and up
  line: f32,      // the horizon
  round: f32,     // cells the ground passes in one loop
  place: f32,     // from 0 to 1 through the loop
  lit: f32,
  scale: f32,     // pixels for one cell
  spare: f32,
}
@group(0) @binding(0) var<uniform> scene: Scene;

fn is_light(cell: vec2f) -> bool {
  if (cell.y >= scene.line) { return false; }
  let far = length(vec2f(cell.x - scene.middle.x, scene.line - cell.y) / scene.reach);
  let glow = (exp(-far * far * 2.6) * 0.8 + exp(-far * 1.9) * 0.1 - 0.05)
    * smoothstep(0.0, 10.0, cell.y) * smoothstep(0.0, 24.0, cell.x) * smoothstep(0.0, 24.0, scene.extent.x - cell.x);
  let off = (cell - scene.middle) / scene.extent / vec2f(1.0, 1.6);
  return glow * clamp((scene.lit * 1.3 - length(off)) * 3.0, 0.0, 1.0) > threshold(vec2u(cell));
}
/** Whether the dot with this number on its line is there. */
fn is_ground(n: i32, passed: f32, row: i32, y: f32, round: i32) -> bool {
  let down = (y - scene.line) / (scene.extent.y - scene.line);
  let dx = (f32(n) - passed + 0.5 - scene.middle.x) / scene.reach.x;
  let bright = exp(-dx * dx * (3.0 + down * 9.0)) * pow(1.0 - down, 1.2) * scene.lit;
  let mine = n % round;
  return bright >= 0.01 && chance(row * 131 + mine / (7 + row * 2) * 17) < bright * 1.15
    && 0.55 + bright * 0.4 > threshold(vec2u(u32(mine), u32(y)));
}

@fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = at.xy / scene.scale;
  let cell = floor(p);
  var amount = 0.0;
  if (cell.y < scene.line) {
    amount = f32(is_light(cell));
  } else {
    let under = i32(cell.y - scene.line);
    if (under >= 3 && under % 3 == 0) {
      let row = under / 3;
      let round = i32(floor(scene.round * (1.0 + f32(row) * 0.12) + 0.5));
      let passed = scene.place * f32(round);
      // One pixel can touch two dots. Each counts for as much of it as it covers.
      let half_pixel = 0.5 / scene.scale;
      let left = p.x - half_pixel + passed;
      let right = p.x + half_pixel + passed;
      let first = floor(left);
      let split = clamp(first + 1.0, left, right);
      amount = (split - left) * f32(is_ground(i32(first), passed, row, cell.y, round));
      if (right > split) { amount += (right - split) * f32(is_ground(i32(first) + 1, passed, row, cell.y, round)); }
      amount *= scene.scale;
    }
  }
  return mix(scene.paper, scene.ink, clamp(amount, 0.0, 1.0));
}
