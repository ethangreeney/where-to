// Transparent, regret-minimizing ranking.
//
// Philosophy: surface the places you're LEAST likely to regret, and show the
// evidence. Every place gets a score out of 100 built from three named signals
// — Quality, Confidence, Proximity — and each signal's strength is returned so
// the UI can show exactly why a place ranks where it does. No secret sauce.
//
// "Fit" (does this place actually serve what you asked for?) is handled earlier
// as a relevance gate, not a scored signal: places that don't match are simply
// not shown, rather than ranked with a misleading low score.

const PRICE_MAP = {
  PRICE_LEVEL_FREE: 1,
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
}

function priceToNumber(priceLevel) {
  if (priceLevel == null) return null
  if (typeof priceLevel === 'number') return priceLevel
  return PRICE_MAP[priceLevel] ?? null
}

export function haversineMeters(a, b) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function formatDistance(m) {
  if (m == null) return '—'
  if (m < 950) return `${Math.round(m / 10) * 10} m`
  return `${(m / 1000).toFixed(1)} km`
}

// Weight the three signals based on what the user asked for. Always sums to 100.
function buildWeights(intent) {
  const w = { quality: 50, confidence: 20, proximity: 30 }

  // Quick / open-now intent → being genuinely close matters more.
  if (intent.wantsOpenNow || intent.occasion === 'quick') {
    w.proximity += 10
    w.quality -= 6
    w.confidence -= 4
  }
  // Date / treat / high-end → quality leads, distance matters less.
  if (intent.occasion === 'date' || intent.occasion === 'treat' || intent.wantsHighEnd) {
    w.quality += 10
    w.proximity -= 10
  }

  const total = w.quality + w.confidence + w.proximity
  for (const k of Object.keys(w)) w[k] = (w[k] / total) * 100
  return w
}

function whyRanked({ qualityScore, conf, prox, openNow, intent, adjRating, n }) {
  const bits = []
  if (qualityScore > 0.75 && conf > 0.55) bits.push('strong rating backed by lots of reviews')
  else if (qualityScore > 0.75) bits.push('excellent rating')
  else if (qualityScore > 0.55 && conf > 0.6) bits.push('reliably well-rated')
  else if (conf < 0.3) bits.push('promising but few reviews so far')

  if (prox > 0.8) bits.push('very close')
  else if (prox > 0.55) bits.push('an easy trip')

  if (intent.wantsOpenNow && openNow) bits.push('open now')

  if (!bits.length) bits.push(`adjusted rating ${adjRating.toFixed(1)}★ from ${n} reviews`)
  const s = bits.join(', ')
  return s.charAt(0).toUpperCase() + s.slice(1) + '.'
}

export function rankPlaces(places, center, radiusMeters, intent) {
  const weights = buildWeights(intent)
  const PRIOR_MEAN = 3.7
  const PRIOR_WEIGHT = 12

  const scored = places.map((place) => {
    const loc = place.location
    const distance = loc ? haversineMeters(center, { lat: loc.latitude, lng: loc.longitude }) : null
    const R = typeof place.rating === 'number' ? place.rating : null
    const n = place.userRatingCount || 0

    // Bayesian-adjusted rating: shrink toward the prior when reviews are sparse,
    // so a 4.9 with 6 reviews can't beat a 4.5 with 2,000.
    const adjRating = R == null ? PRIOR_MEAN : (PRIOR_WEIGHT * PRIOR_MEAN + n * R) / (PRIOR_WEIGHT + n)
    const qualityScore = Math.max(0, Math.min(1, (adjRating - 3.0) / 1.8))
    const conf = Math.max(0, Math.min(1, Math.log10(n + 1) / Math.log10(501)))
    const prox = distance == null ? 0.4 : Math.max(0, Math.min(1, 1 - distance / radiusMeters))

    // Each signal carries a 0–1 strength (shown as a segmented bar) plus a short,
    // human note. No decimal point arithmetic on display — just strength + fact.
    const breakdown = [
      {
        key: 'quality',
        label: 'Quality',
        strength: qualityScore,
        note: R == null ? 'not yet rated' : `${R.toFixed(1)}★ rating`,
      },
      {
        key: 'confidence',
        label: 'Confidence',
        strength: conf,
        note: `${n.toLocaleString()} review${n === 1 ? '' : 's'}`,
      },
      {
        key: 'proximity',
        label: 'Proximity',
        strength: prox,
        note: `${formatDistance(distance)} away`,
      },
    ]

    const score = Math.round(
      qualityScore * weights.quality + conf * weights.confidence + prox * weights.proximity
    )
    const openNow = place.currentOpeningHours?.openNow
    const priceNum = priceToNumber(place.priceLevel)

    const flags = []
    if (openNow === false) flags.push('closed')
    if (openNow == null) flags.push('hours-unknown')
    if (n < 15) flags.push('few-reviews')

    return {
      id: place.id,
      name: place.displayName?.text || 'Unnamed',
      primaryType: place.primaryTypeDisplayName?.text || '',
      rating: R,
      reviews: n,
      adjustedRating: +adjRating.toFixed(2),
      priceLevel: priceNum,
      distanceMeters: distance == null ? null : Math.round(distance),
      distanceText: formatDistance(distance),
      openNow: openNow ?? null,
      address: place.formattedAddress || '',
      mapsUri: place.googleMapsUri || '',
      summary: place.editorialSummary?.text || '',
      photoName: place.photos?.[0]?.name || null,
      location: loc ? { lat: loc.latitude, lng: loc.longitude } : null,
      score,
      breakdown,
      flags,
      why: whyRanked({ qualityScore, conf, prox, openNow, intent, adjRating, n }),
    }
  })

  // Sort: when the user wants somewhere open now, open places lead; then score.
  scored.sort((a, b) => {
    if (intent.wantsOpenNow) {
      const ao = a.openNow === false ? 0 : 1
      const bo = b.openNow === false ? 0 : 1
      if (ao !== bo) return bo - ao
    }
    return b.score - a.score
  })

  return { results: scored, weights }
}
