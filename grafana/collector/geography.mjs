// Bounded aggregate dimensions only; never retain IP addresses or visitor identifiers.
const limit = 1000;
const clean = (value) => typeof value === 'string' && /^[\p{L}\p{M}\p{N} .,'’-]{1,64}$/u.test(value) ? value : 'Unknown';
const escape = (value) => value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
export function recordGeography(map, geo) {
  if (!geo || typeof geo !== 'object') return;
  const country = /^[A-Z]{2}$/.test(geo.country || '') ? geo.country : 'Unknown';
  const region = clean(geo.region), city = clean(geo.city);
  const key = JSON.stringify([country, region, city]);
  const bucket = map.has(key) || map.size < limit ? key : '["Unknown","Unknown","Unknown"]';
  map.set(bucket, (map.get(bucket) || 0) + 1);
}
export function geographyMetrics(map) {
  const lines = ['# HELP portfolio_geo_pageviews_total Pageviews by approximate geographic location', '# TYPE portfolio_geo_pageviews_total counter'];
  for (const [key, count] of map) {
    const [country, region, city] = JSON.parse(key);
    lines.push(`portfolio_geo_pageviews_total{country="${escape(country)}",region="${escape(region)}",city="${escape(city)}"} ${count}`);
  }
  return lines;
}
