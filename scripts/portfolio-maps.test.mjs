import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => JSON.parse(readFileSync(new URL('../'+p, import.meta.url),'utf8'));
const root = 'grafana/provisioning/dashboards/json/';
test('three map views use local assets, same data source and non-overlapping layout', () => {
 const a=read(root+'portfolio-analytics.json'), b=read(root+'folders/Portfolio/portfolio-analytics.json');
 assert.deepEqual(a,b);
 const maps=a.panels.filter(p=>p.type==='geomap');
 assert.equal(maps.length,3);
 for(const p of maps) {
   assert.equal(p.options.basemap.type,'xyz');
   assert.match(p.options.basemap.config.url,/^\/public\/maps\/portfolio\/dark-tile\.svg/);
   assert.equal(p.targets[0].format,'table');
   assert.match(p.targets[0].expr,/portfolio_geo_pageviews_total/);
 }
 assert.match(maps[1].targets[0].expr,/country="IN"/);
 assert.equal(maps[2].options.layers[1].type,'heatmap');
 for(let i=0;i<a.panels.length;i++) for(let j=i+1;j<a.panels.length;j++) {
   const x=a.panels[i].gridPos,y=a.panels[j].gridPos;
   assert.ok(x.x+x.w<=y.x||y.x+y.w<=x.x||x.y+x.h<=y.y||y.y+y.h<=x.y, 'Overlapping panels');
 }
});
test('India lookup has all 36 states/UTs and common region aliases',()=>{
 const regions=read('grafana/map-assets/india-regions.json');
 assert.equal(regions.length,36);
 for(const code of ['KA','IN-KA','Karnataka','LA','JK','DH','IN-TS','TG']) assert.ok(regions.some(r=>r.keys.includes(code)),code);
 for(const file of ['india-soi.geojson','world-land.geojson']) {
   const data=read('grafana/map-assets/'+file);
   assert.equal(data.type,'FeatureCollection');
   assert.ok(data.features.length>0);
 }
});
