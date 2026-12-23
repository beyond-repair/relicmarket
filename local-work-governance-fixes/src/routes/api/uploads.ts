import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/uploads')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get('origin')
        const host = request.headers.get('host')
        if (origin && host && new URL(origin).host !== host) {
          return Response.json({ error: 'Cross-site upload blocked.' }, { status: 403 })
        }
        const { getCookie } = await import('@tanstack/react-start/server')
        const { userFromSessionToken } = await import('../../server/auth')
        const { getDb } = await import('../../server/db/client')
        const { hitRateLimit } = await import('../../server/rate')
        const { detectUpload, saveBytes, uploadKind } = await import('../../server/storage')
        const { stageUploadRecord } = await import('../../server/listings')
        const db = getDb()
        const actor = await userFromSessionToken(db, getCookie('rm_session'))
        if (!actor) return Response.json({ error: 'Sign in to upload.' }, { status: 401 })
        try {
          await hitRateLimit(db, `upload:${actor.id}`, 30, 600)
        } catch {
          return Response.json({ error: 'Too many uploads.' }, { status: 429 })
        }
        const form = await request.formData()
        const file = form.get('file')
        if (!(file instanceof File)) return Response.json({ error: 'Choose a file.' }, { status: 400 })
        const bytes = Buffer.from(await file.arrayBuffer())
        const detected = detectUpload(bytes, file.type)
        if (!detected) return Response.json({ error: 'That file type is not allowed.' }, { status: 415 })
        const prefix = detected.kind === 'document' ? `private/docs/${actor.id}` : `public/staging/${actor.id}`
        try {
          const saved = await saveBytes(bytes, detected.contentType, prefix)
          await stageUploadRecord(db, {
            userId: actor.id,
            key: saved.key,
            kind: uploadKind(detected.contentType),
            contentType: detected.contentType,
            byteSize: bytes.length,
            filename: file.name.slice(0, 180),
          })
          return Response.json({ key: saved.key, contentType: detected.contentType })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Upload failed'
          return Response.json({ error: message }, { status: 400 })
        }
      },
    },
  },
})
