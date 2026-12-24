// The site's dots: chance and threshold of shared/scene.ts, number for number.

/** A fixed random number from 0 to 1 for a whole number. */
export fn chance(n: i32) -> f32 {
  var h = (bitcast<u32>(n) ^ 0x9e3779b9u) * 0x85ebca6bu;
  h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
  return f32(h ^ (h >> 16u)) / 4294967296.0;
}
/** The 8 by 8 pattern that decides which cells are dots. */
export fn threshold(cell: vec2u) -> f32 {
  var value = 0u;
  let x = cell.x & 7u;
  let y = cell.y & 7u;
  let mixed = x ^ y;
  for (var bit = 0u; bit < 3u; bit++) {
    value |= (((mixed >> bit) & 1u) << (5u - bit * 2u)) | (((y >> bit) & 1u) << (4u - bit * 2u));
  }
  return (f32(value) + 0.5) / 64.0;
}
