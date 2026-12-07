import { describe, expect, it } from 'vitest';
import { RequestMetrics, renderMetrics } from './metrics';

describe('prometheus exposition', () => {
  it('renders HELP, TYPE and labelled samples, escaping label values', () => {
    const text = renderMetrics([
      { name: 'aegis_node_up', help: 'Node up.', type: 'gauge', samples: [{ name: 'aegis_node_up', labels: { node: 'storage-node-1' }, value: 1 }, { name: 'aegis_node_up', labels: { node: 'a"b' }, value: 0 }] },
    ]);
    expect(text).toBe('# HELP aegis_node_up Node up.\n# TYPE aegis_node_up gauge\naegis_node_up{node="storage-node-1"} 1\naegis_node_up{node="a\\"b"} 0\n');
  });

  it('counts requests per route and status class and keeps a cumulative histogram', () => {
    const m = new RequestMetrics();
    m.observe('GET', '/api/nodes', 200, 0.004);
    m.observe('GET', '/api/nodes', 200, 0.3);
    m.observe('GET', '/api/nodes', 404, 0.02);
    const text = renderMetrics(m.families());
    expect(text).toContain('aegis_http_requests_total{method="GET",route="/api/nodes",status="2xx"} 2');
    expect(text).toContain('aegis_http_requests_total{method="GET",route="/api/nodes",status="4xx"} 1');
    expect(text).toContain('aegis_http_request_duration_seconds_bucket{method="GET",route="/api/nodes",le="0.005"} 1');
    expect(text).toContain('aegis_http_request_duration_seconds_bucket{method="GET",route="/api/nodes",le="0.5"} 3');
    expect(text).toContain('aegis_http_request_duration_seconds_bucket{method="GET",route="/api/nodes",le="+Inf"} 3');
    expect(text).toContain('aegis_http_request_duration_seconds_count{method="GET",route="/api/nodes"} 3');
  });
});
