// The mascot from the nine shapes of src/walk.ts, sharp at any size.

struct View {
  corner: vec2f,   // where its own 0, 0 is, in pixels
  target_size: vec2f,
  ink: vec4f,
  paper: vec4f,
  unit: f32,       // pixels for one of its units
  halo: f32,       // bare ground around it, in its units
  cell: f32,       // pixels for one dot of its lighter parts, or 0 for a flat tone
  spare: f32,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> corners: array<vec4f>;

struct Out { @builtin(position) position: vec4f }

@vertex fn vs_main(@builtin(vertex_index) n: u32) -> Out {
  let low = vec2f(-6.0, -4.0);
  let high = vec2f(78.0, 66.0);
  let pick = vec2f(f32((n == 1u) || (n == 2u) || (n == 4u)), f32((n == 2u) || (n == 4u) || (n == 5u)));
  let at = (view.corner + mix(low, high, pick) * view.unit) / view.target_size;
  var out: Out;
  out.position = vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
  return out;
}

fn corner_of(shape: u32, n: u32) -> vec2f {
  let both = corners[shape * 2u + n / 2u];
  return select(both.zw, both.xy, n % 2u == 0u);
}
/** How far outside a shape, negative inside. */
fn outside(shape: u32, p: vec2f) -> f32 {
  var near = 1e9;
  var side = 1.0;
  var before = corner_of(shape, 3u);
  for (var n = 0u; n < 4u; n++) {
    let here = corner_of(shape, n);
    let edge = before - here;
    let away = p - here;
    let off = away - edge * clamp(dot(away, edge) / max(dot(edge, edge), 1e-6), 0.0, 1.0);
    near = min(near, dot(off, off));
    let above = p.y >= here.y;
    let below = p.y < before.y;
    let left = edge.x * away.y > edge.y * away.x;
    if ((above && below && left) || (!above && !below && !left)) { side = -side; }
    before = here;
  }
  return side * sqrt(near);
}
fn covers(far: f32) -> f32 { return clamp(0.5 - far * view.unit, 0.0, 1.0); }
/** Every other dot, with the edges between two dots as soft as one pixel. */
fn weave(p: vec2f) -> f32 {
  let q = fract(p / view.cell * 0.5) * 2.0;
  let even = select(abs(q - 1.5) - 0.5, 0.5 - abs(q - 0.5), q < vec2f(1.0));
  let soft = clamp(even * view.cell * 2.0, vec2f(-1.0), vec2f(1.0));
  return 0.5 + 0.5 * soft.x * soft.y;
}
fn over(under: vec4f, colour: vec4f, amount: f32) -> vec4f {
  let a = colour.a * amount;
  return vec4f(colour.rgb * a, a) + under * (1.0 - a);
}

@fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixels = at.xy - view.corner;
  let p = pixels / view.unit;
  var far: array<f32, 9>;
  var near = 1e9;
  for (var n = 0u; n < 9u; n++) {
    far[n] = outside(n, p);
    near = min(near, far[n]);
  }
  var colour = vec4f(0.0);
  if (view.halo > 0.0) { colour = over(colour, view.paper, covers(near - view.halo)); }
  var tones = array<u32, 3>(0u, 1u, 6u);
  for (var n = 0u; n < 3u; n++) {
    let shape = tones[n];
    var tone = 0.55;
    if (view.cell > 0.0) {
      // The dots belong to the paper, so they move with it.
      let anchor = select(corner_of(shape, 0u), corner_of(shape, 2u), shape == 6u);
      tone = weave(pixels - anchor * view.unit);
    }
    colour = over(colour, view.ink, covers(far[shape]) * tone);
  }
  for (var n = 2u; n < 6u; n++) { colour = over(colour, view.ink, covers(far[n])); }
  for (var n = 7u; n < 9u; n++) { colour = over(colour, view.paper, covers(far[n])); }
  return colour;
}
