// Proyeccion equirectangular simple: lat/lon -> metros locales (x este, y norte)
// con origen en el centro del aeropuerto. Suficiente para un area de pocos km.
const R = 6371000; // radio terrestre en metros
const DEG = Math.PI / 180;

export function project(lat: number, lon: number, originLat: number, originLon: number): [number, number] {
  const x = (lon - originLon) * DEG * R * Math.cos(originLat * DEG);
  const y = (lat - originLat) * DEG * R;
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

export function unproject(x: number, y: number, originLat: number, originLon: number): [number, number] {
  const lat = originLat + y / (DEG * R);
  const lon = originLon + x / (DEG * R * Math.cos(originLat * DEG));
  return [lat, lon];
}
