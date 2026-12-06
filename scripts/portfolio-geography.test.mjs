import test from 'node:test';
import assert from 'node:assert/strict';
import { TelemetryStore } from '../grafana/collector/store.mjs';
test('geography aggregates and does not retain IP or session labels', () => {
  const s = new TelemetryStore();
  for (let i=0;i<2;i++) s.recordPageview({ geography: {country:'IN',region:'Karnataka',city:'Bengaluru',ip:'192.0.2.1'} });
  const m = s.toPrometheusFormat();
  assert.match(m,/portfolio_geo_pageviews_total\{country="IN",region="Karnataka",city="Bengaluru"\} 2/);
  assert.ok(!m.includes('192.0.2.1'));
  s.recordPageview({geography:{country:'bad',city:'bad\nlabel',region:'bad|label'}});
  assert.match(s.toPrometheusFormat(),/country="Unknown",region="Unknown",city="Unknown"/);
  for(let i=0;i<1100;i++) s.recordPageview({geography:{country:'IN',city:'City '+i}});
  assert.ok(s.geography.size<=1001);
});
