// Material definitions — E in MPa (N/mm²), Fy/Fu in MPa, density in kg/m³
export const MATERIALS = [
  { name: 'Steel S235',      E: 210000, Fy: 235,  Fu: 360,  G: 81000, density: 7850, poisson: 0.30 },
  { name: 'Steel S275',      E: 210000, Fy: 275,  Fu: 430,  G: 81000, density: 7850, poisson: 0.30 },
  { name: 'Steel S355',      E: 210000, Fy: 355,  Fu: 510,  G: 81000, density: 7850, poisson: 0.30 },
  { name: 'Steel S460',      E: 210000, Fy: 460,  Fu: 570,  G: 81000, density: 7850, poisson: 0.30 },
  { name: 'Aluminum 6061-T6',E:  70000, Fy: 241,  Fu: 290,  G: 26000, density: 2700, poisson: 0.33 },
  { name: 'Aluminum 6063-T5',E:  70000, Fy: 145,  Fu: 186,  G: 26000, density: 2700, poisson: 0.33 },
  { name: 'Custom',          E: null,   Fy: null,  Fu: null,  G: null,  density: null, poisson: null },
];
