// Coordinates are [longitude, latitude] (GeoJSON order).

function isValidCoords(latitude, longitude) {
    return (
      typeof latitude === 'number' &&
      typeof longitude === 'number' &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      latitude >= -90 &&
      latitude <= 90 &&
      longitude >= -180 &&
      longitude <= 180
    );
  }
  
  // Compass bearing from one point to another, in degrees (0 = north).
  function bearing(from, to) {
    const toRad = (d) => (d * Math.PI) / 180;
    const toDeg = (r) => (r * 180) / Math.PI;
  
    const lat1 = toRad(from[1]);
    const lat2 = toRad(to[1]);
    const dLng = toRad(to[0] - from[0]);
  
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x =
      Math.cos(lat1) * Math.sin(lat2) -
      Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  
    return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
  }
  
  module.exports = { isValidCoords, bearing };