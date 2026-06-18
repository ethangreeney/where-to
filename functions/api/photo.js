// GET /api/photo?name=places/<id>/photos/<ref>&w=400
// Resolves a Google Places photo reference to its hosted image and redirects to
// it, so the API key never reaches the browser. The photo name is validated to
// the exact "places/<id>/photos/<ref>" shape — no slashes can be injected, so
// this can't be turned into a proxy for arbitrary URLs.

const NAME_RE = /^places\/[A-Za-z0-9_.-]+\/photos\/[A-Za-z0-9_.-]+$/

export async function onRequestGet({ request, env }) {
  const key = env.GOOGLE_MAPS_API_KEY
  if (!key) return new Response('missing key', { status: 500 })

  const url = new URL(request.url)
  const name = url.searchParams.get('name') || ''
  const w = Math.min(Math.max(parseInt(url.searchParams.get('w') || '400', 10) || 400, 80), 1200)
  if (!NAME_RE.test(name)) return new Response('bad photo reference', { status: 400 })

  try {
    const api = `https://places.googleapis.com/v1/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true&key=${key}`
    const res = await fetch(api)
    if (!res.ok) return new Response('no photo', { status: 404 })
    const data = await res.json()
    if (!data.photoUri) return new Response('no photo', { status: 404 })
    return new Response(null, {
      status: 302,
      headers: { Location: data.photoUri, 'Cache-Control': 'public, max-age=86400' },
    })
  } catch {
    return new Response('photo error', { status: 502 })
  }
}
