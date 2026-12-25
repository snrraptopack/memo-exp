import { performance } from 'node:perf_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToString } from '@auwla/server';
import { mount, resetScheduler, setScheduler } from '@auwla/runtime';
import '@auwla/runtime/hydrate';
import { parseHTML } from 'linkedom';
import { TABLE_SOURCE, DASHBOARD_SOURCE, compileScenario } from './scenarios';

const outDir = join(import.meta.dirname, 'dist');
mkdirSync(outDir, { recursive: true });

const tableServerPath = join(outDir, 'table.server.compiled.ts');
const tableClientPath = join(outDir, 'table.client.compiled.ts');
const dashboardServerPath = join(outDir, 'dashboard.server.compiled.ts');
const dashboardClientPath = join(outDir, 'dashboard.client.compiled.ts');

writeFileSync(tableServerPath, compileScenario(TABLE_SOURCE, 'server'));
writeFileSync(tableClientPath, compileScenario(TABLE_SOURCE, 'client'));
writeFileSync(dashboardServerPath, compileScenario(DASHBOARD_SOURCE, 'server'));
writeFileSync(dashboardClientPath, compileScenario(DASHBOARD_SOURCE, 'client'));

const tableServerMod = await import(pathToFileURL(tableServerPath).href);
const tableClientMod = await import(pathToFileURL(tableClientPath).href);
const dashboardServerMod = await import(pathToFileURL(dashboardServerPath).href);
const dashboardClientMod = await import(pathToFileURL(dashboardClientPath).href);

interface BenchmarkMetric {
  name: string;
  serverRenderMs: number;
  serverThroughputOpsPerSec: number;
  htmlBytes: number;
  markedBytes: number;
  markerOverheadRatio: string;
  clientHydrateMs: number;
}

function benchmarkSync(
  name: string,
  serverApp: { App(id: string, parent: null): Node },
  clientApp: { App(id: string, parent: null): Node },
  iterations = 100,
): BenchmarkMetric {
  // The compiled module registers `App` as a root under its component key (`defineComponent`).
  // 1. Measure Server Render Time (plain HTML)
  // Warmup
  for (let i = 0; i < 10; i++) renderToString(serverApp.App, { markers: false });

  const startServer = performance.now();
  for (let i = 0; i < iterations; i++) {
    renderToString(serverApp.App, { markers: false });
  }
  const endServer = performance.now();
  const serverRenderMs = (endServer - startServer) / iterations;
  const serverThroughputOpsPerSec = Math.round(1000 / serverRenderMs);

  // 2. Measure HTML Sizes
  const plainHtml = renderToString(serverApp.App, { markers: false });
  const markedHtml = renderToString(serverApp.App, { markers: true });
  const htmlBytes = Buffer.byteLength(plainHtml, 'utf8');
  const markedBytes = Buffer.byteLength(markedHtml, 'utf8');
  const markerOverheadRatio = `${(((markedBytes - htmlBytes) / htmlBytes) * 100).toFixed(1)}%`;
  // 3. Measure Client Hydration Time (under real DOM environment)
  const { document: clientDocument } = parseHTML('<!DOCTYPE html><html><body></body></html>');
  globalThis.document = clientDocument as unknown as Document;
  const host = clientDocument.createElement('div');
  clientDocument.body.appendChild(host);
  for (let i = 0; i < 5; i++) {
    host.innerHTML = markedHtml;
    // A mismatch would discard the server's nodes and mount fresh, timing the wrong path.
    const served = host.querySelector('main, div');
    const m = mount(host, clientApp.App);
    if (served === null || !host.contains(served)) throw new Error(`${name}: hydration did not adopt the server render`);
    m.unmount();
  }

  const startHydrate = performance.now();
  for (let i = 0; i < iterations; i++) {
    host.innerHTML = markedHtml;
    const m = mount(host, clientApp.App);
    m.unmount();
  }
  const endHydrate = performance.now();
  const clientHydrateMs = (endHydrate - startHydrate) / iterations;
  host.parentNode?.removeChild(host);

  return {
    name,
    serverRenderMs: Number(serverRenderMs.toFixed(3)),
    serverThroughputOpsPerSec,
    htmlBytes,
    markedBytes,
    markerOverheadRatio,
    clientHydrateMs: Number(clientHydrateMs.toFixed(3)),
  };
}

console.log('========================================================================================');
console.log('                 AUWLA SSR & HYDRATION BENCHMARK (Phase 4 String-Writer)         ');
console.log('========================================================================================\n');

setScheduler((fn) => fn());

const tableResults = benchmarkSync('Table (1,000 Keyed Rows)', tableServerMod, tableClientMod, 50);
const dashboardResults = benchmarkSync('Dashboard (Cards + Branch)', dashboardServerMod, dashboardClientMod, 200);

resetScheduler();

const results = [tableResults, dashboardResults];

console.log(
  'Scenario'.padEnd(30),
  'Server (ms)'.padStart(12),
  'Throughput'.padStart(14),
  'HTML Size'.padStart(12),
  'Marked Size'.padStart(12),
  'Overhead'.padStart(10),
  'Hydrate (ms)'.padStart(14),
);
console.log('-'.repeat(110));

for (const r of results) {
  console.log(
    r.name.padEnd(30),
    `${r.serverRenderMs} ms`.padStart(12),
    `${r.serverThroughputOpsPerSec} ops/s`.padStart(14),
    `${r.htmlBytes} B`.padStart(12),
    `${r.markedBytes} B`.padStart(12),
    r.markerOverheadRatio.padStart(10),
    `${r.clientHydrateMs} ms`.padStart(14),
  );
}

console.log('\n========================================================================================');
console.log('Notes:');
console.log('- Server render uses compiled server views (server-string mode, wiki5).');
console.log('- LinkeDOM (server-dom mode) is preserved as the correctness oracle for tests.');
console.log('========================================================================================\n');
