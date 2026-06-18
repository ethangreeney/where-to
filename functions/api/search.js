// POST /api/search
// Body: { lat?, lng?, address?, radius (meters), query (free text) }
// Returns: { center, intent, count, results, weights }

import { parseIntent, assessRelevance } from './_lib/intent.js'
import { geocode, reverseGeocode, textSearch, nearbySearch, isFoodPlace } from './_lib/places.js'
import { rankPlaces } from './_lib/rank.js'

// Map a geocoded location label to a local food-ish subreddit for "what do
// locals say" links. Best-effort; falls back to a plain Reddit search.
const LOCAL_SUBS = [
  ['auckland', 'auckland'],
  ['wellington', 'wellington'],
  ['christchurch', 'chch'],
  ['queenstown', 'queenstown'],
  ['new zealand', 'newzealand'],
  ['sydney', 'sydney'],
  ['melbourne', 'melbourne'],
  ['brisbane', 'brisbane'],
  ['perth', 'perth'],
  ['adelaide', 'adelaide'],
  ['london', 'london'],
  ['dublin', 'dublin'],
]
function localSub(label) {
  const l = (label || '').toLowerCase()
  for (const [needle, sub] of LOCAL_SUBS) if (l.includes(needle)) return sub
  return null
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

export async function onRequestPost({ request, env }) {
  const mapsKey = env.GOOGLE_MAPS_API_KEY
  if (!mapsKey) return json({ error: 'Server is missing its Google Maps key.' }, 500)

  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid request.' }, 400)
  }

  const radius = Math.max(200, Math.min(Number(body.radius) || 2000, 50000))
  const rawQuery = (body.query || '').toString().slice(0, 200)

  // 1. Resolve the search centre.
  let center
  let centerLabel = ''
  try {
    if (typeof body.lat === 'number' && typeof body.lng === 'number') {
      center = { lat: body.lat, lng: body.lng }
      centerLabel = (await reverseGeocode(center.lat, center.lng, mapsKey)) || 'Your location'
    } else if (body.address) {
      const g = await geocode(body.address.toString().slice(0, 200), mapsKey)
      center = { lat: g.lat, lng: g.lng }
      centerLabel = g.label
    } else {
      return json({ error: 'Tell me where to look — share your location or type a place.' }, 400)
    }
  } catch (e) {
    return json({ error: e.message || 'Could not resolve that location.' }, 400)
  }

  // 2. Understand the request (Gemini, with graceful fallback).
  const intent = await parseIntent(rawQuery, env)

  // 3. Fetch candidate places.
  let places
  try {
    const useText = !!(intent.searchQuery && intent.searchQuery.trim())
    places = useText
      ? await textSearch({
          query: intent.searchQuery,
          center,
          radiusMeters: radius,
          openNow: false,
          apiKey: mapsKey,
        })
      : await nearbySearch({ center, radiusMeters: radius, apiKey: mapsKey })
  } catch (e) {
    return json({ error: e.message || 'Search failed.' }, 502)
  }

  // 4. Keep only real food places inside the radius.
  const foodPlaces = places.filter(isFoodPlace)

  // 5. Relevance gate: when the diner named a specific food, drop candidates
  // that don't actually serve it (a kebab shop for a "fish and chips" search).
  // Only show what fits, rather than ranking irrelevant places with a low score.
  let candidates = foodPlaces
  let relevanceApplied = false
  const wantedSpecificFood =
    (intent.cuisines && intent.cuisines.length) || (intent.foodKeywords && intent.foodKeywords.length)
  if (wantedSpecificFood && foodPlaces.length) {
    const verdicts = await assessRelevance(rawQuery, foodPlaces, env)
    if (verdicts) {
      const kept = foodPlaces.filter((_, i) => (verdicts.get(i) ?? 1) >= 1)
      if (kept.length) {
        candidates = kept
        relevanceApplied = true
      }
    }
  }

  // 6. Rank transparently.
  const { results, weights } = rankPlaces(candidates, center, radius, intent)

  // Distance hard-filter: text search biases rather than restricts, so trim
  // anything beyond the chosen radius (keep a little slack for edge rounding).
  const within = results.filter((r) => r.distanceMeters == null || r.distanceMeters <= radius * 1.1)

  return json({
    center: { ...center, label: centerLabel },
    radius,
    intent,
    count: within.length,
    weights,
    relevanceApplied,
    redditSub: localSub(centerLabel),
    results: within.slice(0, 15),
  })
}

export const onRequestGet = () =>
  json({ ok: true, service: 'where-to', hint: 'POST here with { lat, lng, radius, query }.' })
