export const PH_CENTER = {
  latitude: 4.8156,
  longitude: 7.0498,
};

export const MAX_SERVICE_RADIUS_KM = 30;

export const PH_BOUNDS = {
  low: { latitude: 4.54, longitude: 6.77 },
  high: { latitude: 5.09, longitude: 7.33 },
};

export function getDistanceFromPHKm(latitude: number, longitude: number): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const latitudeDelta = toRadians(latitude - PH_CENTER.latitude);
  const longitudeDelta = toRadians(longitude - PH_CENTER.longitude);

  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(PH_CENTER.latitude)) *
      Math.cos(toRadians(latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function isWithinPortHarcourtRadius(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    getDistanceFromPHKm(latitude, longitude) <= MAX_SERVICE_RADIUS_KM
  );
}

export function isRiversAddressObject(geo: { region?: string | null }): boolean {
  const region = geo.region?.trim().toLowerCase();
  return !region || region.includes("rivers");
}
