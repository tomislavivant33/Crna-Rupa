// Zajedničko za server i igrača: konstante, crna rupa i izgradnja grada
export const ROUND = 300;                       // trajanje runde u sekundama
export const G = 20;                            // gravitacija
export const HOLE = { x: 0, y: 45, z: -115 };     // daleko izvan otoka
export const EAT_R = 14;
export const R = 17;                            // polumjer otoka

// jačina crne rupe u trenutku t; svakih 20 s dolazi nalet od 3 s
export function gust(t) { return t > 20 && (t % 20) < 3; }
export function power(t, playing = true) {
  if (!playing) return 0;
  return (6 + 24 * Math.min(1, t / ROUND)) * (gust(t) ? 1.4 : 1);
}
export const key = (x, y, z) => x + ',' + y + ',' + z;

// smjer u kojem rupa vuče (malo strmije od pogleda na nju, da može podići igrača)
export function pullDir(x, y, z) {
  const dx = HOLE.x - x, dy = (HOLE.y - y) * 1.8, dz = HOLE.z - z, l = Math.hypot(dx, dy, dz) || 1;
  return [dx / l, dy / l, dz / l];
}
// igrač je odletio s otoka
export const lost = (x, y, z) => y < -18 || y > 28 || Math.hypot(x, z) > 38;

// Svaka kocka: [x, y, z, boja, čvrstoća]  (čvrstoća 0 = ne može se otkinuti)
export function buildWorld() {
  const list = [], used = new Set();
  const add = (x, y, z, c, s) => {
    const k = key(x, y, z);
    if (used.has(k)) return;
    used.add(k); list.push([x, y, z, c, s]);
  };
  const rnd = (a, b) => a + Math.random() * (b - a);

  // tlo
  for (let x = -R; x < R; x++) for (let z = -R; z < R; z++) {
    const d = Math.hypot(x + .5, z + .5);
    if (d > R) continue;
    const road = Math.abs(x + .5) < 2 || Math.abs(z + .5) < 2;
    add(x, -1, z, road ? 0x555a63 : ((x + z) & 1 ? 0x5fae4a : 0x6cbd55), d > 11 ? Math.round(rnd(26, 46)) : 0);
  }
  // čelični stupovi: nikad se ne otkidaju
  for (const [x, z] of [[-3, -3], [2, 2], [-3, 2], [2, -3], [-12, 0], [11, -1], [0, -12], [-1, 11]])
    for (let y = 0; y < 3; y++) add(x, y, z, y === 2 ? 0xffd23f : 0x3b4250, 0);
  // zgrade
  const houses = [[-11, -11, 6, 0xd9735b], [5, -11, 4, 0xe8c46a], [-11, 5, 4, 0x7aa6d9],
                  [5, 5, 7, 0xb58ad1], [-9, -5, 3, 0xe8e2d0], [6, -5, 3, 0x6fc2b0]];
  for (const [ox, oz, h, color] of houses) {
    const w = h > 3 ? 6 : 4, d = h > 3 ? 6 : 3;
    for (let y = 0; y <= h; y++) for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
      const edge = i === 0 || j === 0 || i === w - 1 || j === d - 1;
      const roof = y === h;
      if (!edge && !roof) continue;
      const mid = i === (w >> 1) || i === (w >> 1) - 1;
      if (!roof && y < 2 && mid && (j === 0 || j === d - 1)) continue;   // vrata
      const win = !roof && y % 2 === 1 && ((i + j) % 2 === 1);
      add(ox + i, y, oz + j, roof ? 0x8a3f3a : win ? 0x9fe3ff : color, Math.round(y < 2 ? rnd(22, 48) : Math.max(7, rnd(9, 34) - y)));
    }
  }
  // drveće
  for (const [x, z] of [[-14, -4], [13, 4], [-5, 13], [4, -15], [-14, 5], [13, -6]]) {
    add(x, 0, z, 0x7b5230, 22); add(x, 1, z, 0x7b5230, 18);
    for (const [dx, dy, dz] of [[0,2,0],[1,2,0],[-1,2,0],[0,2,1],[0,2,-1],[0,3,0]])
      add(x + dx, dy, z + dz, 0x2f8f3e, Math.round(rnd(9, 18)));
  }
  // sanduci i auti
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(rnd(-12, 12)), z = Math.floor(rnd(-12, 12));
    if (Math.abs(x) > 1 || Math.abs(z) > 4) add(x, 0, z, 0xc28a4a, Math.round(rnd(7, 20)));
  }
  for (const [x, z, c] of [[-8, 0, 0xe53935], [7, -1, 0x1e88e5], [0, 7, 0xfdd835]]) {
    add(x, 0, z, c, 14); add(x + 1, 0, z, c, 14); add(x, 1, z, 0x222831, 12);
  }
  return list;
}

// koliko je točka zaklonjena od crne rupe: 0 = nimalo, 1 = potpuno (noge, trup i glava)
export function shelter(grid, x, y, z) {
  const [dx, dy, dz] = pullDir(x, y, z);
  let n = 0;
  for (const h of [.2, .8, 1.4]) for (const side of [-.3, .3])
    for (let s = .5; s < 16; s += .35)
      if (grid.has(key(Math.floor(x + side + dx * s), Math.floor(y + h + dy * s), Math.floor(z + dz * s)))) { n++; break; }
  return n / 6;
}
