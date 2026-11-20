import fs from 'fs';
import path from 'path';
import {
  getOtelEndpoint,
  parseOtelHeaders,
  registerOTel,
} from '@/instrumentation-otel';

describe('Phase 10 — CI, Dependency, and Observability Quality Gates (F-09)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    delete process.env.ENABLE_LOCAL_OTEL;
    delete process.env.OTEL_EXPORTER_OTLP_HEADERS;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('Action 6: OpenTelemetry No-Collector & Configured Mode Contracts', () => {
    it('gracefully skips OTel initialization when no collector endpoint is configured', async () => {
      process.env.NEXT_RUNTIME = 'nodejs';
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
      const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();

      await expect(registerOTel()).resolves.toBeUndefined();

      expect(getOtelEndpoint()).toBeNull();
      expect(consoleLogSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).not.toHaveBeenCalled();

      consoleLogSpy.mockRestore();
      consoleWarnSpy.mockRestore();
    });

    it('correctly appends /v1/traces to custom OTLP endpoint', () => {
      process.env.OTEL_EXPORTER_OTLP_ENDPOINT =
        'http://collector.example.com:4318';
      expect(getOtelEndpoint()).toBe(
        'http://collector.example.com:4318/v1/traces'
      );

      process.env.OTEL_EXPORTER_OTLP_ENDPOINT =
        'http://collector.example.com:4318/v1/traces';
      expect(getOtelEndpoint()).toBe(
        'http://collector.example.com:4318/v1/traces'
      );
    });

    it('parses comma-separated OTLP headers into a key-value record', () => {
      const parsed = parseOtelHeaders('api-key=secret123,tenant-id=ruhvi-prod');
      expect(parsed).toEqual({
        'api-key': 'secret123',
        'tenant-id': 'ruhvi-prod',
      });

      expect(parseOtelHeaders(undefined)).toBeUndefined();
      expect(parseOtelHeaders('   ')).toBeUndefined();
    });

    it('verifies all imported OpenTelemetry packages are declared direct dependencies in package.json', () => {
      const packageJsonPath = path.join(process.cwd(), 'package.json');
      const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      const deps = pkg.dependencies || {};

      const requiredOtelPackages = [
        '@opentelemetry/api',
        '@opentelemetry/exporter-trace-otlp-http',
        '@opentelemetry/instrumentation-express',
        '@opentelemetry/instrumentation-http',
        '@opentelemetry/instrumentation-undici',
        '@opentelemetry/resources',
        '@opentelemetry/sdk-node',
        '@opentelemetry/semantic-conventions',
      ];

      for (const otelPkg of requiredOtelPackages) {
        expect(deps[otelPkg]).toBeDefined();
      }
    });
  });

  describe('Action 5: Next.js and Bundle Analyzer Version Compatibility', () => {
    it('verifies @next/bundle-analyzer major version matches Next.js (v15)', () => {
      const packageJsonPath = path.join(process.cwd(), 'package.json');
      const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

      const nextVersion = pkg.dependencies.next;
      const analyzerVersion = pkg.devDependencies['@next/bundle-analyzer'];

      expect(nextVersion).toMatch(/15\./);
      expect(analyzerVersion).toMatch(/15\./);
    });
  });
});
