import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'

let started = false

/** Starts OTLP export only when OTEL_EXPORTER_OTLP_ENDPOINT is configured. */
export function startTelemetry(): { enabled: boolean; reason: string } {
  if (started) return { enabled: true, reason: 'already-started' }
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  if (!endpoint) return { enabled: false, reason: 'no-endpoint' }
  const url = endpoint.endsWith('/v1/traces') ? endpoint : `${endpoint.replace(/\/$/, '')}/v1/traces`
  const sdk = new NodeSDK({
    serviceName: 'relicmarket',
    resource: resourceFromAttributes({ 'service.name': 'relicmarket' }),
    traceExporter: new OTLPTraceExporter({ url }),
  })
  sdk.start()
  started = true
  return { enabled: true, reason: 'started' }
}
